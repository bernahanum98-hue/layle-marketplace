import { authenticatedUser } from './auth.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { idFormat, matches, pricedProduct } from './marketplace.mjs';
import { checkedText } from './seller-catalog.mjs';

export const recentAdminSession = { maxSessionAge: 10 * 60 };
const reviewFields = `products.id, products.name, sellers.display_name AS sellerName,
  products.moderation_version AS moderationVersion, products.photo_key IS NOT NULL AS hasPhoto`;
const pending = "products.status = 'draft' AND products.moderation_state = 'pending' AND sellers.status = 'active'";
const pageSize = 50;

export async function requireAdmin(request, env, options) {
  const user = await authenticatedUser(request, env, options);
  if (!user.roles.includes('admin')) throw new HttpError(403, 'admin_role_required');
  return user;
}

function afterId(request) {
  const after = new URL(request.url).searchParams.get('after') ?? '';
  if (after && !matches(idFormat, after)) throw new HttpError(400, 'invalid_catalog_filter');
  return after;
}

export async function pendingProducts(request, env) {
  await requireAdmin(request, env);
  const { results } = await env.DB.prepare(`
    SELECT ${reviewFields} FROM products JOIN sellers ON sellers.id = products.seller_id
    WHERE ${pending} AND products.id > ? ORDER BY products.id LIMIT ?
  `).bind(afterId(request), pageSize + 1).all();
  const products = results.slice(0, pageSize);
  return json({ products, nextAfter: results.length > pageSize ? products.at(-1).id : null });
}

async function pendingDetails(productId, request, env) {
  await requireAdmin(request, env);
  const db = env.DB;
  const [header, lines] = await db.batch([
    db.prepare(`
      SELECT ${reviewFields} FROM products JOIN sellers ON sellers.id = products.seller_id
      WHERE products.id = ? AND ${pending}
    `).bind(productId),
    db.prepare(`
      SELECT v.id, v.sku, v.size, v.color
      FROM product_variants AS v JOIN products ON products.id = v.product_id
      JOIN sellers ON sellers.id = products.seller_id
      WHERE products.id = ? AND ${pending} AND v.id > ? ORDER BY v.id LIMIT ?
    `).bind(productId, afterId(request), pageSize + 1),
  ]);
  const product = header.results[0];
  if (!product) throw new HttpError(404, 'product_not_found');
  const variants = lines.results.slice(0, pageSize);
  return json({ product, variants, nextAfter: lines.results.length > pageSize ? variants.at(-1).id : null });
}

async function reviewProduct(productId, request, env) {
  const { id: adminId } = await requireAdmin(request, env, recentAdminSession);
  const { decision, moderationVersion, reason: rawReason } = await readJson(request);
  if (!['approved', 'rejected'].includes(decision) || !Number.isSafeInteger(moderationVersion) || moderationVersion < 1) {
    throw new HttpError(400, 'invalid_review');
  }
  const reason = decision === 'rejected' ? checkedText(rawReason, 240) : '';
  const db = env.DB;
  const approved = decision === 'approved';
  const [audit, changed] = await db.batch([
    db.prepare(`
      INSERT INTO product_reviews (product_id, moderation_version, admin_id, decision, reason)
      SELECT products.id, products.moderation_version, ?, ?, ?
      FROM products JOIN sellers ON sellers.id = products.seller_id
      WHERE products.id = ? AND products.moderation_version = ? AND ${pending}
        AND (? = 0 OR ${pricedProduct})
        AND EXISTS (
          SELECT 1 FROM users JOIN user_roles ON user_roles.user_id = users.id
          WHERE users.id = ? AND users.status = 'active' AND user_roles.role = 'admin'
        )
      ON CONFLICT DO NOTHING
      RETURNING product_id
    `).bind(adminId, decision, reason, productId, moderationVersion, Number(approved), adminId),
    db.prepare(`
      UPDATE products SET status = ?, moderation_state = ?
      WHERE id = ? AND moderation_version = ? AND moderation_state = 'pending'
        AND EXISTS (
          SELECT 1 FROM product_reviews WHERE product_id = products.id AND moderation_version = ?
            AND admin_id = ? AND decision = ?
        )
      RETURNING id, status, moderation_state AS moderationState
    `).bind(approved ? 'active' : 'draft', decision, productId, moderationVersion, moderationVersion, adminId, decision),
  ]);
  if (!audit.results.length || !changed.results.length) throw new HttpError(409, 'review_changed');
  return json(changed.results[0]);
}

export function adminCatalogRoute(path) {
  const match = path.match(/^\/api\/v1\/admin\/products\/([A-Za-z0-9_-]{1,64})(\/review)?$/);
  if (!match) return undefined;
  const [, productId, review] = match;
  return review ? { POST: reviewProduct.bind(null, productId) } : { GET: pendingDetails.bind(null, productId) };
}
