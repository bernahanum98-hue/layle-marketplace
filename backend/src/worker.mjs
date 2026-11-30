import { authPage } from './auth-page.mjs';
import { currentUser, pruneAuth, requestLink, signOut, verifyLink } from './auth.mjs';
import { HttpError, json } from './http.mjs';
import { cancelOrder, catalog, createOrder, listOrders, orderDetail } from './orders.mjs';

const routes = new Map([
  ['/api/v1/health', { GET: () => json({ status: 'ok' }) }],
  ['/auth/sign-in', { GET: () => authPage(false) }],
  ['/auth/verify', { GET: () => authPage(true) }],
  ['/api/v1/auth/email/request', { POST: requestLink }],
  ['/api/v1/auth/email/verify', { POST: verifyLink }],
  ['/api/v1/auth/me', { GET: currentUser }],
  ['/api/v1/auth/logout', { POST: signOut }],
  ['/api/v1/catalog', { GET: catalog }],
  ['/api/v1/orders', { GET: listOrders, POST: createOrder }],
]);

function orderRoute(path) {
  const match = path.match(/^\/api\/v1\/orders\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(\/cancel)?$/);
  if (!match) return undefined;
  const [, id, cancel] = match;
  return cancel ? { POST: cancelOrder.bind(null, id) } : { GET: orderDetail.bind(null, id) };
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      if (url.protocol !== 'https:' || url.origin !== env.APP_ORIGIN) {
        throw new HttpError(421, 'invalid_host');
      }

      const route = routes.get(url.pathname) ?? orderRoute(url.pathname);
      if (!route) throw new HttpError(404, 'not_found');
      if (!Object.hasOwn(route, request.method)) {
        throw new HttpError(405, 'method_not_allowed', { Allow: Object.keys(route).join(', ') });
      }
      if (request.method === 'POST' && request.headers.get('Origin') !== env.APP_ORIGIN) {
        throw new HttpError(403, 'invalid_origin');
      }
      return await route[request.method](request, env, ctx, url.origin);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status, error.headers);
      console.error('marketplace_request_failed');
      return json({ error: 'internal_error' }, 500);
    }
  },

  async scheduled(_event, env) {
    await pruneAuth(env.DB);
  },
};
