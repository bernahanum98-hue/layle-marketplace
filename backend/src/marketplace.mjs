import { authenticatedUser } from './auth.mjs';
import { HttpError } from './http.mjs';

export const currencyFormat = /^[A-Z]{3}$/;
export const idFormat = /^[A-Za-z0-9_-]{1,64}$/;
export const maxPrice = 1_000_000_000_000;
export const pricedProduct = `EXISTS (
  SELECT 1 FROM product_variants AS v JOIN variant_prices AS p ON p.variant_id = v.id
  WHERE v.product_id = products.id AND p.amount_minor BETWEEN 1 AND ${maxPrice}
)`;

export function matches(format, value) {
  return typeof value === 'string' && format.test(value);
}

export async function requireSeller(request, env) {
  const user = await authenticatedUser(request, env);
  if (!user.roles.includes('seller')) throw new HttpError(403, 'order_role_required');
  return user;
}
