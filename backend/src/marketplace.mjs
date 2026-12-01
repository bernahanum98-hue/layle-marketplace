import { authenticatedUser } from './auth.mjs';
import { HttpError } from './http.mjs';

export const currencyFormat = /^[A-Z]{3}$/;
export const idFormat = /^[A-Za-z0-9_-]{1,64}$/;
export const maxPrice = 1_000_000_000_000;

export function matches(format, value) {
  return typeof value === 'string' && format.test(value);
}

export async function requireSeller(request, env) {
  const user = await authenticatedUser(request, env);
  if (!user.roles.includes('seller')) throw new HttpError(403, 'order_role_required');
  return user;
}
