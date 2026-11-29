import { Buffer } from 'node:buffer';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const transitions = {
  pending: ['pending', 'confirmed', 'cancelled'],
  confirmed: ['confirmed', 'preparing', 'cancelled'],
  preparing: ['preparing', 'shipped', 'cancelled'],
  shipped: ['shipped', 'delivered'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
};
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};
function digest(value) { return createHash('sha256').update(value).digest(); }
function fail(status, code) { throw Object.assign(new Error(code), { status }); }
function textField(value, min, max) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) fail(400, 'invalid_fields');
  return value.trim();
}
function integer(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(400, 'invalid_fields');
  return value;
}
function json(value, status = 200, extra = {}) {
  return Response.json(value, { status, headers: { ...headers, ...extra } });
}
function statement(db, sql, ...params) {
  const prepared = db.prepare(sql);
  return params.length ? prepared.bind(...params) : prepared;
}
async function limit(req, limiter) {
  const key = req.headers.get('CF-Connecting-IP') || 'unknown';
  if (!(await limiter.limit({ key })).success) fail(429, 'rate_limit');
}
async function body(req, origin) {
  if (req.headers.has('Origin') && req.headers.get('Origin') !== origin) fail(403, 'invalid_origin');
  if (req.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') fail(415, 'invalid_content_type');
  if (!req.body) fail(400, 'invalid_json');
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let contents = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8192) {
      await reader.cancel();
      fail(413, 'too_large');
    }
    contents += decoder.decode(value, { stream: true });
  }
  let data;
  try { data = JSON.parse(contents + decoder.decode()); } catch { fail(400, 'invalid_json'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'invalid_fields');
  return data;
}
function summary(row, lines) {
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const { id, created_at, status, shipping, paid, tracking } = row;
  return { id, created_at, status, shipping, paid: Boolean(paid), tracking, lines, subtotal, total: shipping === null ? null : subtotal + shipping };
}
function findOrder(db, id) {
  return statement(db, 'SELECT * FROM orders WHERE id=?', id).first();
}
async function linesFor(db, id) {
  const result = await statement(db, 'SELECT sku, name, size, price, quantity FROM order_lines WHERE order_id=? ORDER BY sku', id).all();
  return result.results;
}
async function placeOrder(db, data) {
  const name = textField(data.name, 2, 100);
  const phone = textField(data.phone, 7, 40);
  if (!/^\+?[0-9 ()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7) fail(400, 'invalid_fields');
  const address = textField(data.address, 6, 500);
  const requestId = textField(data.requestId, 43, 43);
  if (!/^[A-Za-z0-9_-]{43}$/.test(requestId) || !Array.isArray(data.lines) || !data.lines.length || data.lines.length > 3) fail(400, 'invalid_fields');
  const lines = data.lines.map(line => {
    if (!line || typeof line !== 'object') fail(400, 'invalid_fields');
    return [textField(line.sku, 1, 30), integer(line.quantity, 1, 99)];
  }).sort(([a], [b]) => a.localeCompare(b));
  if (new Set(lines.map(([sku]) => sku)).size !== lines.length) fail(400, 'invalid_fields');
  const skuParams = lines.map(([sku]) => sku);
  const marks = skuParams.map(() => '?').join(',');
  const products = await statement(db, 'SELECT * FROM variants WHERE sku IN (' + marks + ')', ...skuParams).all();
  const productBySku = new Map(products.results.map(product => [product.sku, product]));
  if (productBySku.size !== lines.length) fail(400, 'invalid_product');

  const tokenHash = digest(requestId).toString('hex');
  const requestHash = digest(JSON.stringify([name, phone, address, lines])).toString('hex');
  const id = 'LY-' + randomBytes(8).toString('hex').toUpperCase();
  await db.batch([
    statement(db, 'INSERT INTO orders (id, token_hash, request_hash, name, phone, address) VALUES (?,?,?,?,?,?) ON CONFLICT(token_hash) DO NOTHING', id, tokenHash, requestHash, name, phone, address),
    ...lines.map(([sku, quantity]) => {
      const product = productBySku.get(sku);
      return statement(db, 'INSERT INTO order_lines (order_id, sku, name, size, price, quantity) SELECT id, ?,?,?,?,? FROM orders WHERE id=? AND token_hash=?',
        sku, product.name, product.size, product.price, quantity, id, tokenHash);
    }),
  ]);
  const saved = await statement(db, 'SELECT id, request_hash FROM orders WHERE token_hash=?', tokenHash).first();
  if (saved.request_hash !== requestHash) fail(409, 'request_conflict');
  return saved.id;
}
async function reviseOrder(db, id, data) {
  const current = await findOrder(db, id);
  if (!current) fail(404, 'order_missing');
  if (current.version !== data.version) fail(409, 'stale_order');
  const status = data.status;
  if (!transitions[current.status].includes(status) || ['cancelled', 'delivered'].includes(current.status)) fail(400, 'invalid_status');
  const shipping = data.shipping === null ? null : integer(data.shipping, 0, 1_000_000);
  const tracking = textField(data.tracking, 0, 100);
  if (typeof data.paid !== 'boolean') fail(400, 'invalid_fields');
  if (['confirmed', 'preparing', 'shipped', 'delivered'].includes(status) && shipping === null) fail(400, 'shipping_required');
  if ((data.paid && !['confirmed', 'preparing', 'shipped', 'delivered'].includes(status)) || (current.paid && status === 'cancelled')) fail(400, 'invalid_payment');
  if (['shipped', 'delivered'].includes(status) && (!tracking || !data.paid)) fail(400, 'shipping_details_required');
  let updated;
  try {
    updated = await statement(db, 'UPDATE orders SET status=?, shipping=?, paid=?, tracking=?, version=version+1 WHERE id=? AND version=? RETURNING *',
      status, shipping, Number(data.paid), tracking, id, current.version).first();
  } catch (error) {
    if ([error.message, error.cause].some(detail => String(detail).includes('insufficient_stock'))) fail(409, 'insufficient_stock');
    throw error;
  }
  if (!updated) fail(409, 'stale_order');
  return summary(updated, await linesFor(db, id));
}
async function listOrders(db, url) {
  const before = url.searchParams.get('before');
  const cursor = before === null ? Number.MAX_SAFE_INTEGER : integer(Number(before), 1, Number.MAX_SAFE_INTEGER);
  const status = url.searchParams.get('status') || '';
  const orderId = (url.searchParams.get('order') || '').trim().toUpperCase();
  if (status && !Object.hasOwn(transitions, status)) fail(400, 'invalid_status');
  if (orderId && !/^LY-[0-9A-F]{16}$/.test(orderId)) fail(400, 'invalid_order_id');
  const size = 30;
  const selection = 'FROM orders WHERE rowid < ? AND (? = \'\' OR status = ?) AND (? = \'\' OR id = ?) ORDER BY rowid DESC LIMIT ?';
  const args = [cursor, status, status, orderId, orderId, size + 1];
  const [orders, lines, variants, totals] = await db.batch([
    statement(db, 'SELECT rowid AS cursor, * ' + selection, ...args),
    statement(db, 'SELECT * FROM order_lines WHERE order_id IN (SELECT id ' + selection + ') ORDER BY sku', ...args),
    statement(db, 'SELECT * FROM variants ORDER BY name'),
    statement(db, 'SELECT status, count(*) AS count FROM orders GROUP BY status'),
  ]);
  const grouped = new Map();
  for (const { order_id, ...line } of lines.results) {
    if (!grouped.has(order_id)) grouped.set(order_id, []);
    grouped.get(order_id).push(line);
  }
  const rows = orders.results.slice(0, size);
  return {
    orders: rows.map(row => ({
      ...summary(row, grouped.get(row.id) || []), name: row.name, phone: row.phone,
      address: row.address, version: row.version, options: transitions[row.status],
    })),
    next: orders.results.length > size ? rows.at(-1).cursor : null,
    variants: variants.results,
    counts: Object.fromEntries(totals.results.map(({ status, count }) => [status, count])),
  };
}
async function serveAsset(env, req, noStore) {
  const url = new URL(req.url);
  if (url.pathname.endsWith('/')) url.pathname += 'index.html';
  const response = await env.ASSETS.fetch(new Request(url, req));
  const next = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) {
    if (key !== 'Cache-Control' || noStore) next.set(key, value);
  }
  return new Response(response.body, { status: response.status, headers: next });
}
async function route(req, env) {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  const isRead = method === 'GET' || method === 'HEAD';
  if (path === '/seller' && isRead) return Response.redirect(new URL('/seller/', url));
  if (isRead && (
    path === '/' || path === '/index.html' || path === '/layleshop-logo.webp' ||
    path === '/commerce/checkout.js' || /^\/layle-media\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.(webp|png|jpg|mp4|svg|css)$/.test(path)
  )) return serveAsset(env, req, false);

  const password = env.SHOP_ADMIN_PASSWORD;
  if (!password || password.length < 16) {
    if (method === 'GET' && path === '/api/shop') return json({ active: false });
    fail(503, 'sales_unavailable');
  }
  const db = env.DB;
  if (path.startsWith('/seller/')) {
    const expected = digest('Basic ' + Buffer.from('seller:' + password).toString('base64'));
    if (!timingSafeEqual(digest(req.headers.get('Authorization') || ''), expected)) {
      await limit(req, env.ADMIN_LIMIT);
      return json({ error: 'sign_in_required' }, 401, { 'WWW-Authenticate': 'Basic realm="Layleshop Seller", charset="UTF-8"' });
    }
    if (isRead && (path === '/seller/' || path === '/seller/seller.js')) return serveAsset(env, req, true);
    if (method === 'GET' && path === '/seller/api/orders') return json(await listOrders(db, url));
    const sale = path.match(/^\/seller\/api\/orders\/(LY-[0-9A-F]{16})$/);
    if (method === 'POST' && sale) return json(await reviseOrder(db, sale[1], await body(req, url.origin)));
    const stock = path.match(/^\/seller\/api\/stock\/([A-Z0-9-]{1,30})$/);
    if (method === 'POST' && stock) {
      const data = await body(req, url.origin);
      const count = integer(data.stock, 0, 1_000_000);
      const previous = integer(data.previous, 0, 1_000_000);
      const result = await statement(db, 'UPDATE variants SET stock=? WHERE sku=? AND stock=?', count, stock[1], previous).run();
      if (!result.meta.changes) fail(409, 'stale_stock');
      return json({ stock: count });
    }
    fail(404, 'not_found');
  }
  if (method === 'GET' && path === '/api/shop') {
    const variants = await db.prepare('SELECT sku, stock > 0 AS available FROM variants').all();
    return json({
      active: Boolean(variants.results.length),
      availability: Object.fromEntries(variants.results.map(({ sku, available }) => [sku, Boolean(available)])),
    });
  }
  if (method === 'POST' && path === '/api/orders') {
    await limit(req, env.ORDER_LIMIT);
    const id = await placeOrder(db, await body(req, url.origin));
    console.log({ event: 'order_request_accepted' });
    return json({ id }, 201);
  }
  if (method === 'POST' && path === '/api/track') {
    await limit(req, env.TRACK_LIMIT);
    const data = await body(req, url.origin);
    if (typeof data.id !== 'string' || !/^LY-[0-9A-F]{16}$/.test(data.id) ||
        typeof data.key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.key)) fail(404, 'order_missing');
    const order = await findOrder(db, data.id);
    if (!order || !timingSafeEqual(digest(data.key), Buffer.from(order.token_hash, 'hex'))) fail(404, 'order_missing');
    return json(summary(order, await linesFor(db, order.id)));
  }
  fail(404, 'not_found');
}
export default {
  async fetch(req, env) {
    try { return await route(req, env); }
    catch (error) {
      if (!error.status) console.error({ event: 'shop_request_failed', kind: error.name });
      return json({ error: error.status ? error.message : 'server_error' }, error.status || 500);
    }
  },
};
