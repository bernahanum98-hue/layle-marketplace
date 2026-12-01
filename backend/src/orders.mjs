import { authenticatedUser, sha256 } from './auth.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { currencyFormat, idFormat, matches, maxPrice, requireSeller } from './marketplace.mjs';

const countryFormat = /^[A-Z]{2}$/;
const keyFormat = /^[A-Za-z0-9_-]{16,64}$/;
const cursorFormat = /^(\d{1,12})\.([a-f0-9-]{36})$/;
const pageSize = 50;

export async function activeMarkets(_request, env) {
  const { results } = await env.DB.prepare(`
    SELECT countries.code, countries.name, markets.currency_code AS currency, currencies.minor_digits AS minorDigits
    FROM markets JOIN countries ON countries.code = markets.country_code
    JOIN currencies ON currencies.code = markets.currency_code
    WHERE markets.enabled = 1 ORDER BY countries.name, countries.code
  `).all();
  return json({ markets: results });
}

export async function ownedSellers(request, env) {
  const user = await requireSeller(request, env);
  const { results } = await env.DB.prepare(`
    SELECT id, display_name AS name FROM sellers WHERE owner_id = ? AND status = 'active' ORDER BY display_name, id
  `).bind(user.id).all();
  return json({ sellers: results });
}

export async function catalog(request, env) {
  const { searchParams } = new URL(request.url);
  const country = searchParams.get('country');
  const after = searchParams.get('after') ?? '';
  if (!matches(countryFormat, country) || (after && !matches(idFormat, after))) {
    throw new HttpError(400, 'invalid_catalog_filter');
  }

  const { results } = await env.DB.prepare(`
    SELECT markets.currency_code AS currency, products.name,
      product_variants.id AS variantId, product_variants.seller_id AS sellerId,
      product_variants.sku, product_variants.size, product_variants.color,
      product_variants.stock > 0 AS inStock, variant_prices.amount_minor AS unitPriceMinor,
      CASE WHEN products.photo_key IS NOT NULL THEN '/media/products/' || products.id END AS imageUrl,
      (SELECT object_key FROM product_media
       WHERE product_media.product_id = products.id AND object_key IN (
         'layle-media/denim-offers/comfort.webp', 'layle-media/denim-offers/marcus.webp',
         'layle-media/denim-offers/toronto.webp', 'layle-media/mavi-black-pro/product.webp'
       ) ORDER BY position LIMIT 1) AS image
    FROM markets
    JOIN variant_prices USING (currency_code)
    JOIN product_variants ON product_variants.id = variant_prices.variant_id
    JOIN products ON products.id = product_variants.product_id
    JOIN sellers ON sellers.id = product_variants.seller_id
    WHERE markets.country_code = ? AND markets.enabled = 1
      AND products.status = 'active' AND products.moderation_state = 'approved' AND sellers.status = 'active'
      AND product_variants.id > ? AND variant_prices.amount_minor <= ?
    ORDER BY product_variants.id LIMIT ?
  `).bind(country, after, maxPrice, pageSize + 1).all();

  const variants = results.slice(0, pageSize).map((row) => ({ ...row, inStock: Boolean(row.inStock) }));
  return json({ country, variants, nextAfter: results.length > pageSize ? variants.at(-1).variantId : null });
}

function validateCheckout(payload) {
  const { country, currency, sellerId, lines } = payload;
  if (!matches(countryFormat, country) || !matches(currencyFormat, currency) || !matches(idFormat, sellerId) ||
      !Array.isArray(lines) || lines.length === 0 || lines.length > 10) {
    throw new HttpError(400, 'invalid_checkout');
  }

  const ids = new Set();
  const items = lines.map((line) => {
    const { variantId, quantity, unitPriceMinor } = line ?? {};
    if (!matches(idFormat, variantId) || ids.has(variantId) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 99 ||
        !Number.isSafeInteger(unitPriceMinor) || unitPriceMinor < 1 || unitPriceMinor > maxPrice) {
      throw new HttpError(400, 'invalid_order_line');
    }
    ids.add(variantId);
    return { variantId, quantity, unitPriceMinor };
  });
  items.sort((first, second) => first.variantId < second.variantId ? -1 : 1);
  return { country, currency, sellerId, lines: items };
}

const orderFields = `
  orders.id, orders.seller_id AS sellerId, orders.country_code AS country,
  orders.currency_code AS currency, orders.status, orders.created_at AS createdAt,
  orders.pending_expires_at AS pendingExpiresAt, orders.cancellation_reason AS cancellationReason,
  orders.shipment_carrier AS shipmentCarrier, orders.tracking_number AS trackingNumber,
  orders.shipped_at AS shippedAt, orders.delivered_at AS deliveredAt,
  (SELECT minor_digits FROM currencies WHERE code = orders.currency_code) AS minorDigits
`;

function orderLines(db, orderId) {
  return db.prepare(`
    SELECT variant_id AS variantId, sku_snapshot AS sku, name_snapshot AS name,
      size_snapshot AS size, color_snapshot AS color, unit_price_minor AS unitPriceMinor, quantity
    FROM order_lines WHERE order_id = ? ORDER BY variant_id
  `).bind(orderId);
}

function orderResponse(order, lines, status = 200) {
  const subtotalMinor = lines.reduce((total, line) => total + line.unitPriceMinor * line.quantity, 0);
  return json({ ...order, lines, subtotalMinor }, status);
}

export async function createOrder(request, env) {
  const buyer = await authenticatedUser(request, env);
  if (!buyer.roles.includes('buyer')) throw new HttpError(403, 'buyer_role_required');
  const key = request.headers.get('Idempotency-Key');
  if (!matches(keyFormat, key)) throw new HttpError(400, 'invalid_idempotency_key');

  const checkout = validateCheckout(await readJson(request));
  const requestHash = await sha256(JSON.stringify(checkout));
  const { country, currency, sellerId, lines } = checkout;
  const requested = JSON.stringify(lines);
  const db = env.DB;
  const orderId = crypto.randomUUID();

  // D1 executes the batch as one transaction. The generated order ID makes
  // writes after a duplicate-key checkout no-ops.
  const [inserted, , , saved] = await db.batch([
    db.prepare(`
      INSERT INTO orders (id, buyer_id, seller_id, country_code, currency_code, idempotency_key, request_hash, pending_expires_at)
      SELECT ?, ?, ?, ?, ?, ?, ?,
        (SELECT unixepoch() + reservation_minutes * 60 FROM markets WHERE country_code = ?)
      WHERE (
        SELECT count(*)
        FROM json_each(?) AS item
        JOIN product_variants AS v ON v.id = json_extract(item.value, '$.variantId')
        JOIN products AS p ON p.id = v.product_id AND p.seller_id = v.seller_id
        JOIN sellers AS s ON s.id = v.seller_id
        JOIN markets AS m ON m.country_code = ? AND m.currency_code = ? AND m.enabled = 1
        JOIN variant_prices AS price ON price.variant_id = v.id AND price.currency_code = m.currency_code
        WHERE v.seller_id = ? AND p.status = 'active' AND p.moderation_state = 'approved' AND s.status = 'active'
          AND v.stock >= json_extract(item.value, '$.quantity')
          AND price.amount_minor = json_extract(item.value, '$.unitPriceMinor')
      ) = ?
      AND EXISTS (
        SELECT 1 FROM users JOIN user_roles ON user_roles.user_id = users.id
        WHERE users.id = ? AND users.status = 'active' AND user_roles.role = 'buyer'
      )
      ON CONFLICT (buyer_id, idempotency_key) DO NOTHING
    `).bind(orderId, buyer.id, sellerId, country, currency, key, requestHash, country,
      requested, country, currency, sellerId, lines.length, buyer.id),
    db.prepare(`
      INSERT INTO order_lines (
        order_id, seller_id, variant_id, sku_snapshot, name_snapshot,
        size_snapshot, color_snapshot, unit_price_minor, quantity
      )
      SELECT orders.id, orders.seller_id, v.id, v.sku, p.name, v.size, v.color,
        price.amount_minor, json_extract(item.value, '$.quantity')
      FROM orders
      JOIN json_each(?) AS item
      JOIN product_variants AS v ON v.id = json_extract(item.value, '$.variantId')
      JOIN products AS p ON p.id = v.product_id
      JOIN variant_prices AS price ON price.variant_id = v.id AND price.currency_code = orders.currency_code
      WHERE orders.id = ?
    `).bind(requested, orderId),
    db.prepare(`
      UPDATE product_variants
      SET stock = stock - (
        SELECT quantity FROM order_lines WHERE order_id = ? AND variant_id = product_variants.id
      ), stock_version = stock_version + 1
      WHERE id IN (SELECT variant_id FROM order_lines WHERE order_id = ?)
    `).bind(orderId, orderId),
    db.prepare(`
      SELECT ${orderFields}, orders.request_hash AS requestHash FROM orders
      WHERE orders.buyer_id = ? AND orders.idempotency_key = ?
    `).bind(buyer.id, key),
  ]);

  const row = saved.results[0];
  if (!row) throw new HttpError(409, 'order_unavailable');
  const { requestHash: previousHash, ...order } = row;
  if (previousHash !== requestHash) throw new HttpError(409, 'idempotency_conflict');
  const { results } = await orderLines(db, order.id).all();
  return orderResponse(order, results, inserted.meta.changes === 1 ? 201 : 200);
}

export async function orderDetail(id, request, env) {
  const user = await authenticatedUser(request, env);
  const db = env.DB;
  const order = await db.prepare(`
    SELECT ${orderFields} FROM orders JOIN sellers ON sellers.id = orders.seller_id
    WHERE orders.id = ? AND (
      (? = 1 AND orders.buyer_id = ?) OR
      (? = 1 AND sellers.owner_id = ? AND sellers.status = 'active')
    )
  `).bind(id, Number(user.roles.includes('buyer')), user.id, Number(user.roles.includes('seller')), user.id).first();
  if (!order) throw new HttpError(404, 'order_not_found');
  const { results } = await orderLines(db, order.id).all();
  return orderResponse(order, results);
}

export async function listOrders(request, env) {
  const user = await authenticatedUser(request, env);
  const { searchParams } = new URL(request.url);
  const sellerId = searchParams.get('sellerId');
  const cursor = searchParams.get('before');
  const bound = cursor === null ? null : cursor.match(cursorFormat);
  if ((sellerId !== null && !matches(idFormat, sellerId)) || (cursor !== null && !bound)) {
    throw new HttpError(400, 'invalid_order_filter');
  }

  const db = env.DB;
  const sellerView = sellerId !== null;
  if (!user.roles.includes(sellerView ? 'seller' : 'buyer')) throw new HttpError(403, 'order_role_required');
  const scope = sellerView
    ? "orders.seller_id = ? AND sellers.owner_id = ? AND sellers.status = 'active'"
    : 'orders.buyer_id = ?';
  const params = sellerView ? [sellerId, user.id] : [user.id];
  const { results } = await db.prepare(`
    SELECT ${orderFields} FROM orders JOIN sellers ON sellers.id = orders.seller_id
    WHERE ${scope} AND (orders.created_at, orders.id) < (?, ?)
    ORDER BY orders.created_at DESC, orders.id DESC LIMIT ?
  `).bind(...params, bound ? Number(bound[1]) : Number.MAX_SAFE_INTEGER, bound?.[2] ?? '', pageSize + 1).all();

  const orders = results.slice(0, pageSize);
  const last = orders.at(-1);
  return json({
    orders,
    nextBefore: results.length > pageSize ? `${last.createdAt}.${last.id}` : null,
  });
}

export function restoreOrderStock(db, orderSelection, ...params) {
  return db.prepare(`
    WITH returned AS (
      SELECT variant_id, sum(quantity) AS quantity
      FROM order_lines WHERE order_id IN (${orderSelection}) GROUP BY variant_id
    )
    UPDATE product_variants
    SET stock = stock + (SELECT quantity FROM returned WHERE variant_id = product_variants.id),
      stock_version = stock_version + 1
    WHERE id IN (SELECT variant_id FROM returned)
  `).bind(...params);
}

export async function cancelOrder(id, request, env) {
  const buyer = await authenticatedUser(request, env);
  if (!buyer.roles.includes('buyer')) throw new HttpError(403, 'buyer_role_required');
  const db = env.DB;
  const pendingOrder = "SELECT id FROM orders WHERE id = ? AND buyer_id = ? AND status = 'pending'";
  // Restore stock only while the order is pending, then close it in the same batch.
  const [, , current, lines] = await db.batch([
    restoreOrderStock(db, pendingOrder, id, buyer.id),
    db.prepare(`
      UPDATE orders SET status = 'cancelled',
        cancellation_reason = CASE WHEN pending_expires_at <= unixepoch() THEN 'expired' ELSE 'buyer' END
      WHERE id IN (${pendingOrder})
    `).bind(id, buyer.id),
    db.prepare(`
      SELECT ${orderFields} FROM orders WHERE orders.id = ? AND orders.buyer_id = ?
    `).bind(id, buyer.id),
    orderLines(db, id),
  ]);
  const order = current.results[0];
  if (!order) throw new HttpError(404, 'order_not_found');
  if (order.status !== 'cancelled') throw new HttpError(409, 'order_not_pending');
  return orderResponse(order, lines.results);
}

const sellerOrderTransitions = {
  confirm: ['pending', 'confirmed'],
  ship: ['confirmed', 'shipped'],
};

async function shipmentDetails(request) {
  if (!request.body) return [null, null];
  const { shipmentCarrier = '', trackingNumber = '' } = await readJson(request);
  if (typeof shipmentCarrier !== 'string' || typeof trackingNumber !== 'string') {
    throw new HttpError(400, 'invalid_tracking');
  }
  const carrier = shipmentCarrier.trim();
  const number = trackingNumber.trim();
  if (!carrier && !number) return [null, null];
  if (!carrier || carrier.length > 80 || /[\x00-\x1f\x7f]/u.test(carrier) ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(number)) throw new HttpError(400, 'invalid_tracking');
  return [carrier, number];
}

export async function advanceSellerOrder(id, action, request, env) {
  const seller = await requireSeller(request, env);

  const [previous, next] = sellerOrderTransitions[action];
  const shipment = action === 'ship' ? await shipmentDetails(request) : [];
  const shipmentUpdate = action === 'ship' ? ', shipment_carrier = ?, tracking_number = ?, shipped_at = unixepoch()' : '';
  const db = env.DB;
  const ownedOrder = `
    SELECT orders.id FROM orders
    JOIN sellers ON sellers.id = orders.seller_id
    JOIN users ON users.id = sellers.owner_id
    JOIN user_roles ON user_roles.user_id = users.id AND user_roles.role = 'seller'
    WHERE orders.id = ? AND users.id = ? AND users.status = 'active' AND sellers.status = 'active'
  `;
  // Check ownership and the expected state at write time, including races
  // with a buyer's pending-order cancellation.
  const [, current, lines] = await db.batch([
    db.prepare(`
      UPDATE orders SET status = ?${shipmentUpdate}
      WHERE id IN (${ownedOrder}) AND status = ?
        AND (status <> 'pending' OR pending_expires_at IS NULL OR pending_expires_at > unixepoch())
    `).bind(next, ...shipment, id, seller.id, previous),
    db.prepare(`
      SELECT ${orderFields} FROM orders WHERE orders.id IN (${ownedOrder})
    `).bind(id, seller.id),
    orderLines(db, id),
  ]);
  const order = current.results[0];
  if (!order) throw new HttpError(404, 'order_not_found');
  if (order.status !== next) throw new HttpError(409, 'order_status_conflict');
  const [carrier, number] = shipment;
  if (carrier && (order.shipmentCarrier !== carrier || order.trackingNumber !== number)) {
    throw new HttpError(409, 'shipment_already_recorded');
  }
  return orderResponse(order, lines.results);
}

export async function receiveOrder(id, request, env) {
  const buyer = await authenticatedUser(request, env);
  if (!buyer.roles.includes('buyer')) throw new HttpError(403, 'buyer_role_required');
  const db = env.DB;
  const [, current, lines] = await db.batch([
    db.prepare(`
      UPDATE orders SET status = 'delivered', delivered_at = unixepoch()
      WHERE id = ? AND buyer_id = ? AND status = 'shipped' AND EXISTS (
        SELECT 1 FROM users JOIN user_roles ON user_roles.user_id = users.id
        WHERE users.id = orders.buyer_id AND users.status = 'active' AND user_roles.role = 'buyer'
      )
    `).bind(id, buyer.id),
    db.prepare(`
      SELECT ${orderFields} FROM orders WHERE orders.id = ? AND orders.buyer_id = ?
    `).bind(id, buyer.id),
    orderLines(db, id),
  ]);
  const order = current.results[0];
  if (!order) throw new HttpError(404, 'order_not_found');
  if (order.status !== 'delivered') throw new HttpError(409, 'order_status_conflict');
  return orderResponse(order, lines.results);
}
