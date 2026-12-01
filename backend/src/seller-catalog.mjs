import { HttpError, json, readJson } from './http.mjs';
import { currencyFormat, idFormat, matches, maxPrice, pricedProduct, requireSeller } from './marketplace.mjs';

const uuidFormat = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const statuses = ['draft', 'active', 'archived'];
const pageSize = 50;
const maxStock = 1_000_000_000;
const ownedSeller = `
  SELECT sellers.id FROM sellers
  JOIN users ON users.id = sellers.owner_id
  JOIN user_roles ON user_roles.user_id = users.id AND user_roles.role = 'seller'
  WHERE sellers.id = ? AND users.id = ? AND users.status = 'active' AND sellers.status = 'active'
`;
export const ownedProduct = `id = ? AND seller_id IN (${ownedSeller})`;
export const editableProduct = "status = 'draft' AND moderation_state <> 'pending'";
const ownedVariant = `v.id = ? AND v.seller_id IN (${ownedSeller})`;
const productFields = `
  id, name, status, moderation_state AS moderationState, moderation_version AS moderationVersion,
  photo_key IS NOT NULL AS hasPhoto
`;

export async function scopeFor(request, env, sellerId) {
  const { id } = await requireSeller(request, env);
  const scope = [sellerId, id];
  if (!await env.DB.prepare(ownedSeller).bind(...scope).first()) throw new HttpError(404, 'seller_not_found');
  return scope;
}

export function checkedText(value, maxLength) {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_catalog_fields');
  const text = value.trim();
  if (!text.length || text.length > maxLength || /[\x00-\x1f\x7f]/u.test(text)) {
    throw new HttpError(400, 'invalid_catalog_fields');
  }
  return text;
}

function afterId(request) {
  const after = new URL(request.url).searchParams.get('after') ?? '';
  if (after && !matches(idFormat, after)) throw new HttpError(400, 'invalid_catalog_filter');
  return after;
}

function productQuery(db, productId, scope) {
  return db.prepare(`
    SELECT ${productFields},
      (SELECT reason FROM product_reviews
       WHERE product_id = products.id AND moderation_version = products.moderation_version) AS reviewReason
    FROM products WHERE ${ownedProduct}
  `).bind(productId, ...scope);
}

function variantQuery(db, variantId, scope) {
  return db.prepare(`
    SELECT v.id, v.product_id AS productId, v.sku, v.size, v.color, v.stock, v.stock_version AS stockVersion
    FROM product_variants AS v WHERE ${ownedVariant}
  `).bind(variantId, ...scope);
}

async function listSellerProducts(sellerId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const db = env.DB;
  const [page, currencies] = await db.batch([
    db.prepare(`
      SELECT ${productFields} FROM products
      WHERE seller_id IN (${ownedSeller}) AND id > ? ORDER BY id LIMIT ?
    `).bind(...scope, afterId(request), pageSize + 1),
    db.prepare('SELECT code, minor_digits AS minorDigits FROM currencies ORDER BY code'),
  ]);
  const products = page.results.slice(0, pageSize);
  return json({
    products, currencies: currencies.results,
    nextAfter: page.results.length > pageSize ? products.at(-1).id : null,
  });
}

async function createProduct(sellerId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const { id, name: rawName } = await readJson(request);
  if (!matches(uuidFormat, id)) throw new HttpError(400, 'invalid_catalog_fields');
  const name = checkedText(rawName, 120);
  const db = env.DB;
  const [inserted, current] = await db.batch([
    db.prepare(`
      INSERT INTO products (id, seller_id, name)
      SELECT ?, id, ? FROM (${ownedSeller}) WHERE true
      ON CONFLICT DO NOTHING RETURNING id, name, status
    `).bind(id, name, ...scope),
    productQuery(db, id, scope),
  ]);
  const product = current.results[0];
  if (!product || product.name !== name) throw new HttpError(409, 'product_conflict');
  return json(product, inserted.results.length ? 201 : 200);
}

async function sellerProduct(sellerId, productId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const db = env.DB;
  const [current, page] = await db.batch([
    productQuery(db, productId, scope),
    db.prepare(`
      SELECT v.id, v.sku, v.size, v.color, v.stock, v.stock_version AS stockVersion,
        (SELECT json_group_array(json_object('currency', currency_code, 'amountMinor', amount_minor))
         FROM variant_prices WHERE variant_id = v.id) AS prices
      FROM product_variants AS v
      WHERE v.product_id IN (SELECT id FROM products WHERE ${ownedProduct}) AND v.id > ?
      ORDER BY v.id LIMIT ?
    `).bind(productId, ...scope, afterId(request), pageSize + 1),
  ]);
  const product = current.results[0];
  if (!product) throw new HttpError(404, 'product_not_found');
  const variants = page.results.slice(0, pageSize).map((variant) => ({
    ...variant, prices: JSON.parse(variant.prices),
  }));
  return json({ product, variants, nextAfter: page.results.length > pageSize ? variants.at(-1).id : null });
}

async function updateProduct(sellerId, productId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const { name: rawName, status, expectedName, expectedStatus, expectedModerationVersion } = await readJson(request);
  const name = checkedText(rawName, 120);
  if (typeof expectedName !== 'string' || expectedName.length > 512 ||
      !statuses.includes(status) || !statuses.includes(expectedStatus) ||
      !Number.isSafeInteger(expectedModerationVersion) || expectedModerationVersion < 0) {
    throw new HttpError(400, 'invalid_catalog_fields');
  }
  const submit = status === 'active';
  const db = env.DB;
  const [saved, current] = await db.batch([
    db.prepare(`
      UPDATE products SET name = ?, status = ?, moderation_state = ?, moderation_version = moderation_version + 1
      WHERE ${ownedProduct}
        AND name = ? AND status = ? AND moderation_version = ?
        AND (name = ? OR (${editableProduct}))
        AND (? = 0 OR ((${editableProduct}) AND ${pricedProduct}))
      RETURNING ${productFields}, NULL AS reviewReason
    `).bind(name, submit ? 'draft' : status, submit ? 'pending' : 'draft',
      productId, ...scope, expectedName, expectedStatus, expectedModerationVersion, name, Number(submit)),
    productQuery(db, productId, scope),
  ]);
  if (saved.results.length) return json(saved.results[0]);
  const product = current.results[0];
  if (!product) throw new HttpError(404, 'product_not_found');
  if (submit && product.name === name && ['pending', 'approved'].includes(product.moderationState)) return json(product);
  if (product.name !== expectedName || product.status !== expectedStatus ||
      product.moderationVersion !== expectedModerationVersion) throw new HttpError(409, 'catalog_changed');
  if (product.status !== 'draft' || product.moderationState === 'pending') throw new HttpError(409, 'product_review_locked');
  throw new HttpError(409, 'product_needs_price');
}

async function createVariant(sellerId, productId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const { id, sku: rawSku, size: rawSize, color: rawColor } = await readJson(request);
  if (!matches(uuidFormat, id)) throw new HttpError(400, 'invalid_catalog_fields');
  const sku = checkedText(rawSku, 64);
  const size = checkedText(rawSize, 48);
  const color = checkedText(rawColor, 48);
  const db = env.DB;
  const [inserted, current, product] = await db.batch([
    db.prepare(`
      INSERT INTO product_variants (id, product_id, seller_id, sku, size, color)
      SELECT ?, id, seller_id, ?, ?, ? FROM products WHERE ${ownedProduct} AND (${editableProduct})
      ON CONFLICT DO NOTHING RETURNING id
    `).bind(id, sku, size, color, productId, ...scope),
    variantQuery(db, id, scope),
    productQuery(db, productId, scope),
  ]);
  if (!product.results.length) throw new HttpError(404, 'product_not_found');
  const variant = current.results[0];
  if (variant?.productId !== productId || variant.sku !== sku || variant.size !== size || variant.color !== color) {
    const { status, moderationState } = product.results[0];
    if (status !== 'draft' || moderationState === 'pending') throw new HttpError(409, 'product_review_locked');
    throw new HttpError(409, 'variant_conflict');
  }
  return json(variant, inserted.results.length ? 201 : 200);
}

async function updateStock(sellerId, variantId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const { stock, expectedVersion } = await readJson(request);
  if (!Number.isSafeInteger(stock) || stock < 0 || stock > maxStock ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw new HttpError(400, 'invalid_catalog_fields');
  }
  const db = env.DB;
  const [saved, current] = await db.batch([
    db.prepare(`
      UPDATE product_variants AS v SET stock = ?, stock_version = stock_version + (stock <> ?)
      WHERE ${ownedVariant} AND stock_version = ?
      RETURNING stock, stock_version AS stockVersion
    `).bind(stock, stock, variantId, ...scope, expectedVersion),
    variantQuery(db, variantId, scope),
  ]);
  if (saved.results.length) return json(saved.results[0]);
  if (!current.results.length) throw new HttpError(404, 'variant_not_found');
  throw new HttpError(409, 'stock_changed');
}

async function updatePrice(sellerId, variantId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const { currency, amountMinor, expectedAmountMinor } = await readJson(request);
  if (!matches(currencyFormat, currency) || !Number.isSafeInteger(amountMinor) || amountMinor < 1 ||
      amountMinor > maxPrice || (expectedAmountMinor !== null &&
        (!Number.isSafeInteger(expectedAmountMinor) || expectedAmountMinor < 1))) {
    throw new HttpError(400, 'invalid_catalog_fields');
  }
  const db = env.DB;
  const [saved, variant, configured] = await db.batch([
    db.prepare(`
      INSERT INTO variant_prices (variant_id, currency_code, amount_minor)
      SELECT v.id, c.code, ? FROM product_variants AS v JOIN currencies AS c ON c.code = ?
      WHERE ${ownedVariant} AND (
        SELECT amount_minor FROM variant_prices WHERE variant_id = v.id AND currency_code = c.code
      ) IS ?
      ON CONFLICT (variant_id, currency_code) DO UPDATE SET amount_minor = excluded.amount_minor
      RETURNING currency_code AS currency, amount_minor AS amountMinor
    `).bind(amountMinor, currency, variantId, ...scope, expectedAmountMinor),
    variantQuery(db, variantId, scope),
    db.prepare('SELECT code FROM currencies WHERE code = ?').bind(currency),
  ]);
  if (saved.results.length) return json(saved.results[0]);
  if (!variant.results.length) throw new HttpError(404, 'variant_not_found');
  if (!configured.results.length) throw new HttpError(400, 'unsupported_currency');
  throw new HttpError(409, 'price_changed');
}

export function sellerCatalogRoute(path) {
  const products = path.match(/^\/api\/v1\/sellers\/([A-Za-z0-9_-]{1,64})\/products(?:\/([A-Za-z0-9_-]{1,64})(\/variants)?)?$/);
  if (products) {
    const [, sellerId, productId, variants] = products;
    if (variants) return { POST: createVariant.bind(null, sellerId, productId) };
    if (productId) return { GET: sellerProduct.bind(null, sellerId, productId), POST: updateProduct.bind(null, sellerId, productId) };
    return { GET: listSellerProducts.bind(null, sellerId), POST: createProduct.bind(null, sellerId) };
  }
  const variant = path.match(/^\/api\/v1\/sellers\/([A-Za-z0-9_-]{1,64})\/variants\/([A-Za-z0-9_-]{1,64})\/(stock|price)$/);
  if (!variant) return undefined;
  const [, sellerId, variantId, operation] = variant;
  const update = operation === 'stock' ? updateStock : updatePrice;
  return { POST: update.bind(null, sellerId, variantId) };
}
