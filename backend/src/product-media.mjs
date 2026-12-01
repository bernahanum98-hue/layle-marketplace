import { requireAdmin } from './admin-catalog.mjs';
import { HttpError, json, readBytes, securityHeaders } from './http.mjs';
import { editableProduct, ownedProduct, scopeFor } from './seller-catalog.mjs';

const maxBytes = 2 * 1024 * 1024;
const uploadLifetime = 15 * 60;
const pngType = 'image/png';
const jpegType = 'image/jpeg';
const supported = [pngType, jpegType];

function validImage(bytes, type) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dimensions = (width, height) => width > 0 && width <= 4096 && height > 0 && height <= 4096;
  if (type === pngType) {
    if (bytes.length < 57 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
        view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
        !dimensions(view.getUint32(16), view.getUint32(20))) return false;
    let hasData = false;
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = view.getUint32(offset);
      const chunk = view.getUint32(offset + 4);
      const end = offset + 12 + length;
      if (end > bytes.length || chunk === 0x6163544c) return false;
      if (chunk === 0x49444154 && length) hasData = true;
      if (chunk === 0x49454e44) {
        return hasData && length === 0 && end === bytes.length && view.getUint32(offset + 8) === 0xae426082;
      }
      offset = end;
    }
    return false;
  }
  if (bytes.length < 12 || view.getUint16(0) !== 0xffd8 || view.getUint16(bytes.length - 2) !== 0xffd9) return false;
  for (let offset = 2; offset + 8 < bytes.length;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 7 >= bytes.length || marker === 0xda || marker === 0xd9) return false;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    if (marker === 0xc0 || marker === 0xc2) {
      return length >= 8 && dimensions(view.getUint16(offset + 5), view.getUint16(offset + 3));
    }
    offset += length;
  }
  return false;
}

async function uploadPhoto(sellerId, productId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  if (!env.MEDIA) throw new HttpError(503, 'images_unavailable');
  const type = request.headers.get('Content-Type');
  if (!supported.includes(type)) throw new HttpError(415, 'invalid_product_image');
  const db = env.DB;
  const product = await db.prepare(`
    SELECT photo_key AS photoKey, moderation_version AS version FROM products
    WHERE ${ownedProduct} AND (${editableProduct})
  `).bind(productId, ...scope).first();
  if (!product) throw new HttpError(404, 'editable_product_not_found');
  const bytes = await readBytes(request, maxBytes, 'invalid_product_image');
  if (!validImage(bytes, type)) throw new HttpError(400, 'invalid_product_image');

  const key = 'catalog/' + crypto.randomUUID();
  const reserved = await db.prepare(`
    INSERT INTO product_photo_uploads (object_key, product_id)
    SELECT ?, id FROM products WHERE ${ownedProduct} AND (${editableProduct}) AND moderation_version = ?
    RETURNING object_key
  `).bind(key, productId, ...scope, product.version).first();
  if (!reserved) throw new HttpError(409, 'catalog_changed');
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: type } });
  const saved = await db.prepare(`
    UPDATE products SET photo_key = ?
    WHERE ${ownedProduct} AND (${editableProduct}) AND moderation_version = ? AND photo_key IS ?
      AND EXISTS (SELECT 1 FROM product_photo_uploads WHERE object_key = ? AND created_at >= unixepoch() - ?)
    RETURNING id
  `).bind(key, productId, ...scope, product.version, product.photoKey, key, uploadLifetime).first();
  if (!saved) throw new HttpError(409, 'catalog_changed');
  return json({ hasPhoto: true }, 201);
}

async function imageResponse(env, key) {
  if (!env.MEDIA || !key) throw new HttpError(404, 'image_not_found');
  const object = await env.MEDIA.get(key);
  if (!object) throw new HttpError(404, 'image_not_found');
  const type = object.httpMetadata?.contentType;
  if (!supported.includes(type)) {
    await object.body?.cancel();
    throw new HttpError(404, 'image_not_found');
  }
  return new Response(object.body, { headers: securityHeaders({ 'Content-Type': type }) });
}

async function publicPhoto(productId, _request, env) {
  const product = await env.DB.prepare(`
    SELECT photo_key AS key FROM products JOIN sellers ON sellers.id = products.seller_id
    WHERE products.id = ? AND products.status = 'active' AND products.moderation_state = 'approved' AND sellers.status = 'active'
  `).bind(productId).first();
  return imageResponse(env, product?.key);
}

async function sellerPhoto(sellerId, productId, request, env) {
  const scope = await scopeFor(request, env, sellerId);
  const product = await env.DB.prepare(`SELECT photo_key AS key FROM products WHERE ${ownedProduct}`)
    .bind(productId, ...scope).first();
  return imageResponse(env, product?.key);
}

async function reviewPhoto(productId, request, env) {
  await requireAdmin(request, env);
  const product = await env.DB.prepare(`
    SELECT photo_key AS key FROM products JOIN sellers ON sellers.id = products.seller_id
    WHERE products.id = ? AND products.moderation_state = 'pending' AND sellers.status = 'active'
  `).bind(productId).first();
  return imageResponse(env, product?.key);
}

export async function prunePhotos(env) {
  if (!env.MEDIA) return;
  const { results } = await env.DB.prepare(`
    SELECT object_key AS key FROM product_photo_uploads
    WHERE created_at < unixepoch() - ?
      AND NOT EXISTS (SELECT 1 FROM products WHERE photo_key = object_key)
    ORDER BY created_at, object_key LIMIT 50
  `).bind(uploadLifetime).all();
  const keys = results.map(({ key }) => key);
  if (!keys.length) return;
  await env.MEDIA.delete(keys);
  await env.DB.batch(keys.map((key) => env.DB.prepare('DELETE FROM product_photo_uploads WHERE object_key = ?').bind(key)));
}

export function productMediaRoute(path) {
  const seller = path.match(/^\/api\/v1\/sellers\/([A-Za-z0-9_-]{1,64})\/products\/([A-Za-z0-9_-]{1,64})\/image$/);
  if (seller) return { GET: sellerPhoto.bind(null, seller[1], seller[2]), POST: uploadPhoto.bind(null, seller[1], seller[2]) };
  const admin = path.match(/^\/api\/v1\/admin\/products\/([A-Za-z0-9_-]{1,64})\/image$/);
  if (admin) return { GET: reviewPhoto.bind(null, admin[1]) };
  const published = path.match(/^\/media\/products\/([A-Za-z0-9_-]{1,64})$/);
  return published ? { GET: publicPhoto.bind(null, published[1]) } : undefined;
}
