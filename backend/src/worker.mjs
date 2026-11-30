import { authPage } from './auth-page.mjs';
import { currentUser, pruneAuth, requestLink, signOut, verifyLink } from './auth.mjs';
import { HttpError, json } from './http.mjs';

const routes = new Map([
  ['/api/v1/health', ['GET', () => json({ status: 'ok' })]],
  ['/auth/sign-in', ['GET', () => authPage(false)]],
  ['/auth/verify', ['GET', () => authPage(true)]],
  ['/api/v1/auth/email/request', ['POST', requestLink]],
  ['/api/v1/auth/email/verify', ['POST', verifyLink]],
  ['/api/v1/auth/me', ['GET', currentUser]],
  ['/api/v1/auth/logout', ['POST', signOut]],
]);

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      if (url.protocol !== 'https:' || url.origin !== env.APP_ORIGIN) {
        throw new HttpError(421, 'invalid_host');
      }

      const route = routes.get(url.pathname);
      if (!route) throw new HttpError(404, 'not_found');
      const [method, handle] = route;
      if (request.method !== method) throw new HttpError(405, 'method_not_allowed', { Allow: method });
      if (method === 'POST' && request.headers.get('Origin') !== env.APP_ORIGIN) {
        throw new HttpError(403, 'invalid_origin');
      }
      return await handle(request, env, ctx, url.origin);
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
