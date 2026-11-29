import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve, extname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT || 8080);
const origin = new URL(process.env.SHOP_ORIGIN || 'http://localhost:' + port);
if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname)) {
  throw new Error('Set SHOP_ORIGIN to the public HTTPS origin.');
}
const password = process.env.SHOP_ADMIN_PASSWORD;
if (!password || password.length < 16) throw new Error('Set SHOP_ADMIN_PASSWORD to at least 16 characters.');
const adminHash = digest('Basic ' + Buffer.from('seller:' + password).toString('base64'));
const dbPath = resolve(process.env.SHOP_DATABASE || './data/layleshop.sqlite');
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA foreign_keys=ON;
  PRAGMA busy_timeout=4000;
  CREATE TABLE IF NOT EXISTS variants (
    sku TEXT PRIMARY KEY, name TEXT NOT NULL, size TEXT NOT NULL,
    price INTEGER NOT NULL CHECK(price > 0), stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0)
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE,
    request_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', shipping INTEGER CHECK(shipping >= 0),
    paid INTEGER NOT NULL DEFAULT 0, tracking TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS order_lines (
    order_id TEXT NOT NULL REFERENCES orders(id), sku TEXT NOT NULL REFERENCES variants(sku),
    name TEXT NOT NULL, size TEXT NOT NULL, price INTEGER NOT NULL, quantity INTEGER NOT NULL,
    PRIMARY KEY(order_id, sku)
  );
`);
const seed = db.prepare('INSERT OR IGNORE INTO variants (sku, name, size, price) VALUES (?, ?, ?, ?)');
for (const [sku, name] of [
  ['00351A1734', 'Marcus Mavi Pro'],
  ['0017783046', '177 Comfort'],
  ['0010289-A4009', 'Toronto Street'],
]) seed.run(sku, name, '32/32', 4970);

const transitions = {
  pending: ['pending', 'confirmed', 'cancelled'],
  confirmed: ['confirmed', 'preparing', 'cancelled'],
  preparing: ['preparing', 'shipped', 'cancelled'],
  shipped: ['shipped', 'delivered'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
};
const contents = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.css': 'text/css; charset=utf-8',
};
const variant = db.prepare('SELECT * FROM variants WHERE sku=?');
const order = db.prepare('SELECT * FROM orders WHERE id=?');
const orderLines = db.prepare('SELECT sku, name, size, price, quantity FROM order_lines WHERE order_id=? ORDER BY sku');
const visits = new Map();

function digest(value) { return createHash('sha256').update(value).digest(); }
function fail(status, code) { throw Object.assign(new Error(code), { status, code }); }
function textField(value, min, max) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) fail(400, 'invalid_fields');
  return value.trim();
}
function integer(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(400, 'invalid_fields');
  return value;
}
function transaction(action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function rateLimit(req, kind, limit) {
  const minute = Math.floor(Date.now() / 60_000);
  if (visits.get('minute') !== minute) {
    visits.clear();
    visits.set('minute', minute);
  }
  const address = process.env.SHOP_CLIENT_IP_HEADER
    ? String(req.headers[process.env.SHOP_CLIENT_IP_HEADER] || req.socket.remoteAddress).slice(0, 100)
    : req.socket.remoteAddress;
  const key = kind + ':' + address;
  const count = (visits.get(key) || 0) + 1;
  if (visits.size > 5000 || count > limit) fail(429, 'rate_limit');
  visits.set(key, count);
}
async function body(req) {
  if (req.headers.origin && req.headers.origin !== origin.origin) fail(403, 'invalid_origin');
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') fail(415, 'invalid_content_type');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 8192) chunks.push(chunk);
    else {
      req.resume();
      fail(413, 'too_large');
    }
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'invalid_json'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'invalid_fields');
  return value;
}
function orderSummary(row) {
  const lines = orderLines.all(row.id);
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const { id, created_at, status, shipping, paid, tracking } = row;
  return { id, created_at, status, shipping, paid: Boolean(paid), tracking, lines, subtotal, total: shipping === null ? null : subtotal + shipping };
}
function placeOrder(data) {
  const name = textField(data.name, 2, 100);
  const phone = textField(data.phone, 7, 40);
  if (!/^\+?[0-9 ()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7) fail(400, 'invalid_fields');
  const address = textField(data.address, 6, 500);
  const requestId = textField(data.requestId, 43, 43);
  if (!/^[A-Za-z0-9_-]{43}$/.test(requestId) || !Array.isArray(data.lines) || !data.lines.length || data.lines.length > 3) fail(400, 'invalid_fields');
  const lines = data.lines.map(line => {
    if (!line || typeof line !== 'object') fail(400, 'invalid_fields');
    const product = variant.get(textField(line.sku, 1, 30));
    if (!product) fail(400, 'invalid_product');
    return [product.sku, integer(line.quantity, 1, 99), product];
  }).sort(([a], [b]) => a.localeCompare(b));
  if (new Set(lines.map(([sku]) => sku)).size !== lines.length) fail(400, 'invalid_fields');
  const requestKeyHash = digest(requestId).toString('hex');
  const requestHash = digest(JSON.stringify([name, phone, address, lines.map(([sku, qty]) => [sku, qty])])).toString('hex');

  return transaction(() => {
    const existing = db.prepare('SELECT id, request_hash FROM orders WHERE request_id=?').get(requestKeyHash);
    if (existing) {
      if (existing.request_hash !== requestHash) fail(409, 'request_conflict');
      return existing.id;
    }
    const id = 'LY-' + randomBytes(8).toString('hex').toUpperCase();
    db.prepare('INSERT INTO orders (id, token_hash, request_id, request_hash, name, phone, address) VALUES (?,?,?,?,?,?,?)')
      .run(id, requestKeyHash, requestKeyHash, requestHash, name, phone, address);
    const insert = db.prepare('INSERT INTO order_lines (order_id, sku, name, size, price, quantity) VALUES (?,?,?,?,?,?)');
    for (const [sku, quantity, product] of lines) insert.run(id, sku, product.name, product.size, product.price, quantity);
    return id;
  });
}
function reviseOrder(id, data) {
  return transaction(() => {
    const current = order.get(id);
    if (!current) fail(404, 'order_missing');
    if (current.version !== data.version) fail(409, 'stale_order');
    const status = data.status;
    if (!transitions[current.status].includes(status)) fail(400, 'invalid_status');
    if (['cancelled', 'delivered'].includes(current.status)) fail(400, 'invalid_status');
    const shipping = data.shipping === null ? null : integer(data.shipping, 0, 1_000_000);
    const tracking = textField(data.tracking, 0, 100);
    if (typeof data.paid !== 'boolean') fail(400, 'invalid_fields');
    if (['confirmed', 'preparing', 'shipped', 'delivered'].includes(status) && shipping === null) fail(400, 'shipping_required');
    if ((data.paid && !['confirmed', 'preparing', 'shipped', 'delivered'].includes(status)) || (current.paid && status === 'cancelled')) fail(400, 'invalid_payment');
    if (['shipped', 'delivered'].includes(status) && (!tracking || !data.paid)) fail(400, 'shipping_details_required');
    if (current.status === 'pending' && status === 'confirmed') {
      const reserve = db.prepare('UPDATE variants SET stock=stock-? WHERE sku=? AND stock>=?');
      for (const line of orderLines.all(id)) {
        if (!reserve.run(line.quantity, line.sku, line.quantity).changes) fail(409, 'insufficient_stock');
      }
    }
    if (['confirmed', 'preparing'].includes(current.status) && status === 'cancelled') {
      const release = db.prepare('UPDATE variants SET stock=stock+? WHERE sku=?');
      for (const line of orderLines.all(id)) release.run(line.quantity, line.sku);
    }
    db.prepare('UPDATE orders SET status=?, shipping=?, paid=?, tracking=?, version=version+1 WHERE id=?')
      .run(status, shipping, Number(data.paid), tracking, id);
    return orderSummary(order.get(id));
  });
}
function file(req, res, filename, cache = 'no-cache') {
  const path = resolve(root, filename);
  let size;
  try { size = statSync(path).size; } catch { fail(404, 'not_found'); }
  res.writeHead(200, { 'Content-Type': contents[extname(path)], 'Content-Length': size, 'Cache-Control': cache });
  if (req.method === 'HEAD') res.end();
  else createReadStream(path).on('error', () => res.destroy()).pipe(res);
}
async function route(req, res) {
  const pathname = new URL(req.url, origin).pathname;
  const method = req.method;
  if (pathname.startsWith('/seller/')) {
    const header = req.headers.authorization || '';
    if (!timingSafeEqual(digest(header), adminHash)) {
      rateLimit(req, 'seller', 14);
      res.setHeader('WWW-Authenticate', 'Basic realm="Layleshop Seller", charset="UTF-8"');
      return json(res, 401, { error: 'sign_in_required' });
    }
    if (method === 'GET' && pathname === '/seller/') return file(req, res, 'commerce/seller.html', 'no-store');
    if (method === 'GET' && pathname === '/seller/seller.js') return file(req, res, 'commerce/seller.js', 'no-store');
    if (method === 'GET' && pathname === '/seller/api/orders') {
      const before = new URL(req.url, origin).searchParams.get('before');
      const limit = 30;
      const cursor = before === null ? Number.MAX_SAFE_INTEGER : integer(Number(before), 1, Number.MAX_SAFE_INTEGER);
      const rows = db.prepare('SELECT rowid AS cursor, * FROM orders WHERE rowid<? ORDER BY rowid DESC LIMIT ?').all(cursor, limit);
      return json(res, 200, {
        orders: rows.map(row => ({ ...orderSummary(row), name: row.name, phone: row.phone, address: row.address, version: row.version, options: transitions[row.status] })),
        next: rows.length === limit ? rows.at(-1).cursor : null,
        variants: db.prepare('SELECT * FROM variants ORDER BY name').all(),
      });
    }
    const sale = pathname.match(/^\/seller\/api\/orders\/(LY-[0-9A-F]{16})$/);
    if (method === 'POST' && sale) return json(res, 200, reviseOrder(sale[1], await body(req)));
    const stock = pathname.match(/^\/seller\/api\/stock\/([A-Z0-9-]{1,30})$/);
    if (method === 'POST' && stock) {
      const data = await body(req);
      const count = integer(data.stock, 0, 1_000_000);
      const previous = integer(data.previous, 0, 1_000_000);
      if (!variant.get(stock[1])) fail(404, 'invalid_product');
      if (!db.prepare('UPDATE variants SET stock=? WHERE sku=? AND stock=?').run(count, stock[1], previous).changes) fail(409, 'stale_stock');
      return json(res, 200, { stock: count });
    }
    fail(404, 'not_found');
  }
  if (method === 'GET' && pathname === '/api/shop') {
    const variants = db.prepare('SELECT sku, stock > 0 AS available FROM variants').all();
    return json(res, 200, {
      active: Boolean(variants.length),
      availability: Object.fromEntries(variants.map(({ sku, available }) => [sku, Boolean(available)])),
    });
  }
  if (method === 'POST' && pathname === '/api/orders') {
    rateLimit(req, 'order', 12);
    return json(res, 201, { id: placeOrder(await body(req)) });
  }
  if (method === 'POST' && pathname === '/api/track') {
    rateLimit(req, 'track', 60);
    const data = await body(req);
    const row = typeof data.id === 'string' && /^LY-[0-9A-F]{16}$/.test(data.id) && order.get(data.id);
    if (!row || typeof data.key !== 'string' || data.key.length !== 43 ||
        !timingSafeEqual(digest(data.key), Buffer.from(row.token_hash, 'hex'))) fail(404, 'order_missing');
    return json(res, 200, orderSummary(row));
  }
  if (method === 'GET' || method === 'HEAD') {
    if (pathname === '/' || pathname === '/index.html') return file(req, res, 'index.html');
    if (pathname === '/commerce/checkout.js') return file(req, res, 'commerce/checkout.js');
    if (pathname === '/layleshop-logo.webp' || /^\/layle-media\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.(webp|png|jpg|mp4|svg|css)$/.test(pathname)) {
      return file(req, res, pathname.slice(1), 'public, max-age=3600');
    }
  }
  fail(404, 'not_found');
}

const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  try {
    await route(req, res);
  } catch (error) {
    if (!error.status) console.error('Layleshop request failed:', error.code || error.name);
    if (!res.headersSent) json(res, error.status || 500, { error: error.code && error.status ? error.code : 'server_error' });
  }
});
server.listen(port, process.env.BIND_HOST || '127.0.0.1', () => console.log('Layleshop listening on port ' + port));
