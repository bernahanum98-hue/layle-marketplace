import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { chromium } from 'playwright-core';
import { pruneAuth } from '../src/auth.mjs';
import worker from '../src/worker.mjs';

const origin = 'https://marketplace.example.test';
const api = '/api/v1/auth';
const authCookie = '__Host-layle-session';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaHAAAAFEAMERbpc7AAAAAElFTkSuQmCC', 'base64');
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z', 'base64');
const inbox = [];
const sourceDir = fileURLToPath(new URL('../src/', import.meta.url));
const workerOptions = {
  modulesRoot: sourceDir,
  modules: ['worker.mjs', 'admin-catalog.mjs', 'auth-page.mjs', 'auth.mjs', 'http.mjs', 'marketplace.mjs', 'orders.mjs',
    'order-reservations.mjs', 'product-media.mjs', 'seller-catalog.mjs', 'store-page.mjs']
    .map((file) => ({ type: 'ESModule', path: sourceDir + file })),
  compatibilityDate: '2026-07-30',
};
const mf = new Miniflare(convertV4MiniflareOptions({
  ...workerOptions,
  bindings: { APP_ORIGIN: origin, AUTH_RATE_KEY: '21'.repeat(32) },
  d1Databases: { DB: 'layle-db-test' },
  r2Buckets: { MEDIA: 'layle-media-test' },
  assets: {
    directory: fileURLToPath(new URL('../public/', import.meta.url)),
    binding: 'ASSETS',
    run_worker_first: true,
    routerConfig: { has_user_worker: true },
  },
  serviceBindings: {
    AUTH_EMAIL: async (request) => {
      assert.equal(request.method, 'POST');
      assert.equal(new URL(request.url).pathname, '/send');
      const message = await request.json();
      inbox.push(message);
      return new Response(null, { status: message.to === 'reject@example.test' ? 502 : 202 });
    },
  },
}));

let db;
async function migratedDatabase(runtime) {
  const database = await runtime.getD1Database('DB');
  for (const migration of [
    '0001_auth.sql', '0002_marketplace.sql', '0003_order_listing.sql', '0004_email_login_code.sql', '0005_stock_version.sql',
    '0006_catalog_review.sql', '0007_order_reservations.sql', '0008_order_tracking.sql',
  ]) {
    const sql = await readFile(new URL('../migrations/' + migration, import.meta.url), 'utf8');
    await database.batch(sql.split(';').map((statement) => statement.trim()).filter(Boolean).map((statement) => database.prepare(statement)));
  }
  return database;
}
before(async () => {
  db = await migratedDatabase(mf);
});
after(() => mf.dispose());

function dispatch(path, options) {
  return mf.dispatchFetch(origin + path, options);
}

function post(path, body, cookie = '', headers = {}, ip = '192.0.2.1') {
  return dispatch(api + path, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, Cookie: cookie, ...headers },
    body: JSON.stringify(body),
  });
}

function getCookie(response, name) {
  const header = response.headers.getSetCookie().find((value) => value.startsWith(name + '='));
  assert.ok(header);
  assert.match(header, /; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/);
  assert.doesNotMatch(header, /Domain=/i);
  return header.split(';')[0];
}

async function until(read, accept) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const current = await read();
    if (accept(current)) return current;
    await setTimeout(10);
  }
  assert.fail('Timed out waiting for the local email adapter');
}

async function link(email, ip) {
  const start = inbox.length;
  const response = await post('/email/request', { email, role: 'admin' }, '', {}, ip);
  assert.equal(response.status, 202);
  assert.equal(await response.text(), '');
  const browser = getCookie(response, '__Host-layle-login');
  const message = await until(() => inbox.slice(start).find((item) => item.to === email.trim().toLowerCase()), Boolean);
  const url = new URL(message.verificationUrl);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, '/auth/verify');
  assert.equal(url.search, '');
  assert.equal(message.expiresIn, 900);
  const token = url.hash.slice(1);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.match(message.code, /^[0-9]{8}$/);
  return { token, browser, code: message.code };
}

const me = (session) => dispatch(api + '/me', { headers: { Cookie: session } });
const sha256 = async (value) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))).toString('hex');

test('routes, browser pages and transport boundaries', async () => {
  const health = await dispatch('/api/v1/health');
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.equal(health.headers.get('Cache-Control'), 'no-store');
  assert.equal((await dispatch('/missing')).status, 404);
  assert.equal((await dispatch(api + '/email/request')).headers.get('Allow'), 'POST');
  assert.equal((await mf.dispatchFetch('http://marketplace.example.test/api/v1/health')).status, 421);
  assert.equal((await mf.dispatchFetch('https://wrong.example.test/api/v1/health')).status, 421);
  assert.equal((await post('/email/request', { email: 'buyer@example.test' }, '', { Origin: 'https://other.example.test' })).status, 403);
  assert.equal((await dispatch(api + '/logout', { method: 'POST' })).status, 403);
  assert.equal((await me('')).status, 401);

  for (const path of ['/auth/sign-in', '/auth/verify']) {
    const page = await dispatch(path);
    const html = await page.text();
    const nonce = html.match(/<script nonce="([a-f0-9]+)">/)[1];
    assert.match(page.headers.get('Content-Security-Policy'), new RegExp("'nonce-" + nonce + "'"));
    assert.equal(page.headers.get('Referrer-Policy'), 'no-referrer');
    assert.match(html, /<html lang="uz">/);
  }
  for (const path of ['/shop', '/account']) {
    const page = await dispatch(path);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<script type="module" src="\/shop-assets\/store.js"/);
    assert.match(page.headers.get('Content-Security-Policy'), /script-src 'self'/);
  }
  assert.equal((await dispatch('/shop-assets/store.js')).status, 200);
});

test('invalid input is bounded and no-adapter setup fails closed', async () => {
  assert.equal((await post('/email/request', { email: 'invalid' })).status, 400);
  assert.equal((await post('/email/request', ['buyer@example.test'])).status, 400);
  assert.equal((await post('/email/request', { email: 'ok@example.test' }, '', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post('/email/request', { email: 'x'.repeat(2100) })).status, 413);

  const disabled = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: { APP_ORIGIN: origin },
  }));
  try {
    const response = await disabled.dispatchFetch(origin + api + '/email/request', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{"email":"buyer@example.test"}',
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Set-Cookie'), null);
  } finally {
    await disabled.dispose();
  }
});

test('email link requires its original browser and is consumed once under concurrent requests', async () => {
  const { token, browser } = await link('Buyer@Example.Test');
  assert.equal(await db.prepare('SELECT count(*) AS n FROM users').first('n'), 0);
  assert.equal(await db.prepare('SELECT token_hash FROM email_challenges WHERE email = ?').bind('buyer@example.test').first('token_hash'), await sha256(token));
  assert.equal((await post('/email/verify', { token })).status, 400);
  assert.equal((await post('/email/verify', { token }, '__Host-layle-login=' + '77'.repeat(32))).status, 400);

  const responses = await Promise.all([
    post('/email/verify', { token, role: 'admin' }, browser),
    post('/email/verify', { token, role: 'seller' }, browser),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [204, 400]);
  const verified = responses.find((response) => response.status === 204);
  assert.match(verified.headers.getSetCookie().join(' '), /__Host-layle-login=; Path=\/; Max-Age=0/);
  const session = getCookie(verified, authCookie);
  const account = await (await me(session)).json();
  assert.equal(account.email, 'buyer@example.test');
  assert.deepEqual(account.roles, ['buyer']);
  assert.equal(await db.prepare('SELECT token_hash FROM auth_sessions WHERE user_id = ?').bind(account.id).first('token_hash'), await sha256(session.split('=')[1]));

  const next = await link('buyer@example.test');
  const signedIn = await post('/email/verify', { token: next.token }, next.browser + '; ' + session);
  const rotated = getCookie(signedIn, authCookie);
  assert.notEqual(rotated, session);
  assert.deepEqual(await (await me(rotated)).json(), account);
  assert.equal((await me(session)).status, 401);

  const logout = await post('/logout', null, rotated);
  assert.equal(logout.status, 204);
  assert.match(logout.headers.getSetCookie().join(' '), /__Host-layle-session=; Path=\/; Max-Age=0/);
  assert.equal((await me(rotated)).status, 401);
});

test('expired links and sessions, revoked roles, disabled users and cleanup', async () => {
  const expired = await link('expired@example.test');
  await db.prepare("UPDATE email_challenges SET expires_at = 1 WHERE email = 'expired@example.test'").run();
  assert.equal((await post('/email/verify', { token: expired.token }, expired.browser)).status, 400);

  const first = await link('seller@example.test');
  const verified = await post('/email/verify', { token: first.token }, first.browser);
  const session = getCookie(verified, authCookie);
  const { id } = await (await me(session)).json();
  await db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'seller')").bind(id).run();
  assert.deepEqual((await (await me(session)).json()).roles, ['buyer', 'seller']);
  await db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'seller'").bind(id).run();
  assert.deepEqual((await (await me(session)).json()).roles, ['buyer']);

  const repeat = await link('seller@example.test');
  await db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").bind(id).run();
  assert.equal((await me(session)).status, 401);
  assert.equal((await post('/email/verify', { token: repeat.token }, repeat.browser)).status, 400);
  await db.prepare("UPDATE users SET status = 'active' WHERE id = ?").bind(id).run();
  await db.prepare('UPDATE auth_sessions SET expires_at = 1 WHERE user_id = ?').bind(id).run();
  assert.equal((await me(session)).status, 401);
  await db.prepare("INSERT INTO auth_rate_limits VALUES ('expired', 1, 1)").run();
  await pruneAuth(db);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM auth_sessions WHERE expires_at = 1').first('n'), 0);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM email_challenges WHERE expires_at = 1').first('n'), 0);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM auth_rate_limits WHERE key = 'expired'").first('n'), 0);
});

test('email delivery failures invalidate the challenge and throttling caps requests', async () => {
  const rejected = await link('reject@example.test');
  await until(() => db.prepare("SELECT count(*) AS n FROM email_challenges WHERE email = 'reject@example.test'").first('n'), (count) => count === 0);
  assert.equal((await post('/email/verify', { token: rejected.token }, rejected.browser)).status, 400);
  assert.equal((await post('/email/verify-code', { email: 'reject@example.test', code: rejected.code })).status, 400);
  const email = 'rate@example.test';
  for (let attempt = 0; attempt < 3; attempt++) await link(email, '192.0.2.2');
  const limited = await post('/email/request', { email }, '', {}, '192.0.2.3');
  assert.equal(limited.status, 202);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM email_challenges WHERE email = ?').bind(email).first('n'), 3);
  for (let attempt = 0; attempt < 20; attempt++) {
    assert.equal((await post('/email/request', { email }, '', {}, '192.0.2.4')).status, 202);
  }
  const rateResponse = await post('/email/request', { email }, '', {}, '192.0.2.4');
  assert.equal(rateResponse.status, 429);
  assert.match(rateResponse.headers.get('Retry-After'), /^\d+$/);
});

test('email code creates one session without the original browser and consumes its link', async () => {
  const email = 'code-buyer@example.test';
  const ip = '192.0.2.5';
  const old = await link(email, ip);
  const { code, token, browser } = await link(email, ip);
  const storedHash = (tokenHash) => db.prepare('SELECT code_hash FROM email_challenges WHERE token_hash = ?')
    .bind(tokenHash).first('code_hash');
  assert.equal(await storedHash(await sha256(old.token)), null);
  const hash = await storedHash(await sha256(token));
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(hash, await sha256(code));
  assert.equal((await post('/email/verify-code', { email, code }, '',
    { Origin: 'https://other.example.test' }, ip)).status, 403);
  assert.equal((await post('/email/verify-code', { email: 'different@example.test', code }, '', {}, ip)).status, 400);
  const responses = await Promise.all([
    post('/email/verify-code', { email, code, role: 'admin' }, '', {}, ip),
    post('/email/verify-code', { email: email.toUpperCase(), code }, '', {}, ip),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [204, 400]);
  const session = getCookie(responses.find((response) => response.status === 204), authCookie);
  const user = await (await me(session)).json();
  assert.equal(user.email, email);
  assert.deepEqual(user.roles, ['buyer']);
  assert.equal((await post('/email/verify', { token }, browser, {}, ip)).status, 400);

  const oldLink = await post('/email/verify', { token: old.token }, old.browser + '; ' + session, {}, ip);
  assert.equal(oldLink.status, 204);
  assert.equal((await me(session)).status, 401);
});

test('email codes expire and lock after five incorrect guesses across clients', async () => {
  const email = 'code-attempts@example.test';
  const { code } = await link(email, '192.0.2.6');
  const wrong = code === '00000000' ? '11111111' : '00000000';
  for (let attempt = 1; attempt <= 5; attempt++) {
    const response = await post('/email/verify-code', { email, code: wrong }, '', {}, '192.0.2.' + (10 + attempt));
    assert.deepEqual(await response.json(), { error: 'invalid_code' });
    assert.equal(response.status, 400);
    const attempts = await db.prepare('SELECT code_attempts_left FROM email_challenges WHERE email = ?').bind(email).first('code_attempts_left');
    assert.equal(attempts, 5 - attempt);
  }
  assert.equal((await post('/email/verify-code', { email, code }, '', {}, '192.0.2.6')).status, 400);

  const expired = await link(email, '192.0.2.6');
  await db.prepare('UPDATE email_challenges SET expires_at = 1 WHERE email = ?').bind(email).run();
  assert.equal((await post('/email/verify-code', { email, code: expired.code }, '', {}, '192.0.2.6')).status, 400);
});

test('marketplace foreign keys bind variants and orders to their seller and media stays private', async () => {
  await db.batch([
    db.prepare("INSERT INTO users (id, verified_email) VALUES ('u', 'owner@example.test')"),
    db.prepare("INSERT INTO users (id) VALUES ('phone-user')"),
    db.prepare("INSERT INTO auth_identities (user_id, provider, issuer, subject) VALUES ('phone-user', 'phone', 'layle', '+12025550123'), ('u', 'google', 'https://accounts.google.com', 'stable-subject')"),
    db.prepare("INSERT INTO countries VALUES ('TR', 'Türkiye', '+90'), ('US', 'United States', '+1'), ('CA', 'Canada', '+1')"),
    db.prepare("INSERT INTO currencies VALUES ('TRY', 2)"),
    db.prepare("INSERT INTO markets (country_code, currency_code) VALUES ('TR', 'TRY')"),
    db.prepare("INSERT INTO market_locales VALUES ('TR', 'tr-TR')"),
    db.prepare("INSERT INTO sellers (id, owner_id, display_name) VALUES ('s1', 'u', 'One'), ('s2', 'u', 'Two')"),
    db.prepare("INSERT INTO products (id, seller_id, name) VALUES ('p1', 's1', 'Jeans')"),
    db.prepare("INSERT INTO product_variants (id, product_id, seller_id, sku, size, color, stock) VALUES ('v1', 'p1', 's1', 'SKU', '32/32', 'Blue', 3)"),
    db.prepare("INSERT INTO variant_prices VALUES ('v1', 'TRY', 4970)"),
    db.prepare("INSERT INTO product_media VALUES ('p1', 'p1/image.webp', 0)"),
    db.prepare("INSERT INTO orders (id, buyer_id, seller_id, country_code, currency_code, idempotency_key, request_hash) VALUES ('o1', 'u', 's1', 'TR', 'TRY', 'a', 'hash-a'), ('o2', 'u', 's2', 'TR', 'TRY', 'b', 'hash-b')"),
    db.prepare("INSERT INTO order_lines VALUES ('o1', 's1', 'v1', 'SKU', 'Jeans', '32/32', 'Blue', 4970, 1)"),
  ]);
  assert.equal(await db.prepare("SELECT enabled FROM markets WHERE country_code = 'TR'").first('enabled'), 0);
  await assert.rejects(db.prepare("INSERT INTO product_variants (id, product_id, seller_id, sku, size, color, stock) VALUES ('v2', 'p1', 's2', 'SKU2', '30/32', 'Blue', 0)").run(), /FOREIGN KEY/);
  await assert.rejects(db.prepare("UPDATE product_variants SET stock = -1 WHERE id = 'v1'").run(), /CHECK constraint/);
  await assert.rejects(db.prepare("INSERT INTO order_lines VALUES ('o2', 's2', 'v1', 'SKU', 'Jeans', '32/32', 'Blue', 4970, 1)").run(), /FOREIGN KEY/);
  await assert.rejects(db.prepare("UPDATE orders SET idempotency_key = 'a' WHERE id = 'o2'").run(), /UNIQUE constraint/);
  await assert.rejects(db.prepare("INSERT INTO countries VALUES ('XX', 'Invalid', '+1ab')").run(), /CHECK constraint/);
  await assert.rejects(db.prepare("INSERT INTO auth_identities (user_id, provider, issuer, subject) VALUES ('u', 'phone', 'layle', '020 555 0123')").run(), /CHECK constraint/);
  await assert.rejects(db.prepare("INSERT INTO auth_identities (user_id, provider, issuer, subject) VALUES ('u', 'phone', 'layle', '+12025550123')").run(), /UNIQUE constraint/);
  const media = await mf.getR2Bucket('MEDIA');
  await media.put('p1/image.webp', 'private fixture');
  assert.equal(await (await media.get('p1/image.webp')).text(), 'private fixture');
  assert.equal((await dispatch('/p1/image.webp')).status, 404);
});

test('staging Email Sending delivers only to the configured inbox and its link creates a session', async (t) => {
  const localEmail = await mkdtemp(join(tmpdir(), 'layle-staging-email-'));
  const from = 'signin-staging@example.test';
  const to = 'staging-inbox@example.test';
  const staging = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: { APP_ORIGIN: origin, AUTH_RATE_KEY: '21'.repeat(32), STAGING_EMAIL_FROM: from, STAGING_EMAIL_TO: to },
    d1Databases: { DB: 'stage-db-test' },
    email: { send_email: [{ name: 'STAGING_EMAIL', destination_address: to, allowed_sender_addresses: [from] }] },
    resourceTmpPath: localEmail,
  }));
  t.after(async () => {
    await staging.dispose();
    await rm(localEmail, { recursive: true, force: true });
  });
  const database = await migratedDatabase(staging);
  const request = (path, body, cookie = '') => staging.dispatchFetch(origin + api + path, body === undefined
    ? { headers: { Cookie: cookie } }
    : {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(body),
      });

  const other = await request('/email/request', { email: 'other@example.test' });
  assert.equal(other.status, 202);
  assert.equal(await other.text(), '');
  assert.equal(await database.prepare('SELECT count(*) AS n FROM email_challenges').first('n'), 0);

  const allowed = await request('/email/request', { email: to });
  assert.equal(allowed.status, 202);
  const browser = getCookie(allowed, '__Host-layle-login');
  const [file] = await until(async () =>
    (await readdir(localEmail, { recursive: true })).filter((path) => path.endsWith('.txt')),
  (paths) => paths.length > 0);
  const message = await readFile(join(localEmail, file), 'utf8');
  assert.match(message, /15 daqiqa/);
  assert.match(message, /^Kirish kodi: [0-9]{8}$/m);
  const verificationUrl = new URL(message.trim().split('\n\n')[2]);
  assert.equal(verificationUrl.origin, origin);
  assert.equal(verificationUrl.pathname, '/auth/verify');
  assert.equal(verificationUrl.search, '');
  const token = verificationUrl.hash.slice(1);
  assert.match(token, /^[a-f0-9]{64}$/);

  const verified = await request('/email/verify', { token }, browser);
  assert.equal(verified.status, 204);
  const session = getCookie(verified, authCookie);
  assert.equal((await (await request('/me', undefined, session)).json()).email, to);
  assert.equal((await request('/email/verify', { token }, browser)).status, 400);
  assert.equal((await request('/logout', null, session)).status, 204);
  assert.equal((await request('/me', undefined, session)).status, 401);
});

test('staging Resend accepts the original secret name and prefers the canonical binding', async (t) => {
  const to = 'resend-inbox@example.test';
  const calls = [];
  const log = t.mock.method(console, 'error', () => {});
  const staging = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    d1Databases: { DB: 'resend-stage-db-test' },
  }));
  t.after(() => staging.dispose());
  const database = await migratedDatabase(staging);
  const env = {
    DB: database, APP_ORIGIN: origin, AUTH_RATE_KEY: '21'.repeat(32),
    STAGING_EMAIL_TO: to, STAGIN_RESEND_API_KEY: ' test-only-key ',
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options, message: JSON.parse(options.body) });
    if (calls.length === 2) return new Response(null, {
      status: 302, headers: { Location: 'https://other.example.test/' },
    });
    if (calls.length === 3) return Response.json({
      name: 'validation_error',
      message: 'You can only send testing emails to your own email address (private@example.test).',
    }, { status: 403 });
    return Response.json({ id: 'sandbox-test-mail' });
  });
  async function send(path, data, browser = '') {
    const tasks = [];
    const response = await worker.fetch(new Request(origin + api + path, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: browser },
      body: JSON.stringify(data),
    }), env, { waitUntil: (task) => tasks.push(task) });
    await Promise.all(tasks);
    return response;
  }
  const count = () => database.prepare('SELECT count(*) AS n FROM email_challenges').first('n');
  assert.equal((await send('/email/request', { email: 'not-allowed@example.test' })).status, 202);
  assert.equal(await count(), 0);
  assert.equal(calls.length, 0);

  const accepted = await send('/email/request', { email: to.toUpperCase() });
  assert.equal(accepted.status, 202);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.redirect, 'manual');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-only-key');
  assert.equal(calls[0].message.from, 'LAYLE SHOP <onboarding@resend.dev>');
  assert.equal(calls[0].message.to, to);
  assert.match(calls[0].message.text, /^Kirish kodi: [0-9]{8}$/m);
  const verificationUrl = new URL(calls[0].message.text.split('\n\n')[2]);
  assert.equal(verificationUrl.origin, origin);
  assert.equal(verificationUrl.pathname, '/auth/verify');
  const session = await send('/email/verify', { token: verificationUrl.hash.slice(1) },
    getCookie(accepted, '__Host-layle-login'));
  assert.equal(session.status, 204);

  env.STAGING_RESEND_API_KEY = 'canonical-test-key';
  assert.equal((await send('/email/request', { email: to })).status, 202);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.headers.Authorization, 'Bearer canonical-test-key');
  assert.equal(await count(), 0);
  assert.equal((await send('/email/request', { email: to })).status, 202);
  assert.equal(calls.length, 3);
  assert.equal(await count(), 0);
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [
    ['auth_email_delivery_failed', { provider: 'resend', status: 302, reason: 'http_error' }],
    ['auth_email_delivery_failed', { provider: 'resend', status: 403, reason: 'sandbox_recipient_mismatch' }],
  ]);
});

test('staging Resend sends through workerd and does not follow provider redirects', async (t) => {
  const to = 'resend-runtime-inbox@example.test';
  const requests = [];
  const staging = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: {
      APP_ORIGIN: origin, AUTH_RATE_KEY: '21'.repeat(32),
      STAGING_EMAIL_TO: to, STAGING_RESEND_API_KEY: 'test-only-key',
    },
    d1Databases: { DB: 'resend-runtime-test' },
    outboundService: async (outbound) => {
      const request = { url: outbound.url, auth: outbound.headers.get('Authorization') };
      requests.push(request);
      if (outbound.url !== 'https://api.resend.com/emails') return new Response(null, { status: 400 });
      request.body = await outbound.json();
      if (requests.length > 1) return new Response(null, {
        status: 302, headers: { Location: 'https://redirect.example.test/' },
      });
      return Response.json({ id: 'runtime-sandbox-mail' });
    },
  }));
  t.after(() => staging.dispose());
  const database = await migratedDatabase(staging);
  const post = (path, payload, browser = '') => staging.dispatchFetch(origin + api + path, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: browser },
    body: JSON.stringify(payload),
  });

  const issued = await post('/email/request', { email: to });
  assert.equal(issued.status, 202);
  await until(() => requests[0]?.body, Boolean);
  assert.equal(requests[0].url, 'https://api.resend.com/emails');
  assert.equal(requests[0].auth, 'Bearer test-only-key');
  const text = requests[0].body.text;
  const code = text.match(/^Kirish kodi: ([0-9]{8})$/m)[1];
  const verificationUrl = new URL(text.split('\n\n')[2]);
  const token = verificationUrl.hash.slice(1);
  const browser = getCookie(issued, '__Host-layle-login');
  assert.equal((await post('/email/verify-code', { email: to, code })).status, 204);
  assert.equal((await post('/email/verify', { token }, browser)).status, 400);

  assert.equal((await post('/email/request', { email: to })).status, 202);
  await until(() => requests.length, (length) => length === 2);
  await until(() => database.prepare('SELECT count(*) AS n FROM email_challenges').first('n'),
    (count) => count === 0);
  assert.deepEqual(requests.map(({ url }) => url), [
    'https://api.resend.com/emails', 'https://api.resend.com/emails',
  ]);
});

describe('marketplace checkout', () => {
  const catalogPath = '/api/v1/catalog';
  const ordersPath = '/api/v1/orders';
  const quote = { country: 'UZ', currency: 'UZS', sellerId: 'checkout-seller' };
  const trousers = { variantId: 'checkout-trouser', quantity: 2, unitPriceMinor: 25000 };
  const belt = { variantId: 'checkout-belt', quantity: 1, unitPriceMinor: 10000 };
  const fulfillment = { variantId: 'checkout-fulfillment', quantity: 1, unitPriceMinor: 10000 };
  let buyer;
  let seller;
  let otherBuyer;
  let admin;

  async function account(email) {
    const { token, browser } = await link(email, '192.0.2.11');
    const session = getCookie(await post('/email/verify', { token }, browser, {}, '192.0.2.11'), authCookie);
    return { ...(await (await me(session)).json()), session };
  }

  before(async () => {
    buyer = await account('checkout-buyer@example.test');
    seller = await account('checkout-seller@example.test');
    otherBuyer = await account('second-buyer@example.test');
    admin = await account('catalog-admin@example.test');
    await db.batch([
      db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'seller')").bind(seller.id),
      db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'admin')").bind(admin.id),
      db.prepare("INSERT INTO countries VALUES ('UZ', 'Uzbekistan', '+998'), ('GB', 'United Kingdom', '+44')"),
      db.prepare("INSERT INTO currencies VALUES ('UZS', 2)"),
      db.prepare("INSERT INTO markets (country_code, currency_code, enabled) VALUES ('UZ', 'UZS', 1), ('GB', 'UZS', 0)"),
      db.prepare(`
        INSERT INTO sellers (id, owner_id, display_name, status) VALUES
          ('checkout-seller', ?, 'Checkout Seller', 'active'),
          ('checkout-other', ?, 'Other Seller', 'active'),
          ('checkout-disabled', ?, 'Disabled Seller', 'suspended')
      `).bind(seller.id, otherBuyer.id, seller.id),
      db.prepare(`
        INSERT INTO products (id, seller_id, name, status, moderation_state) VALUES
          ('checkout-p', 'checkout-seller', 'Trousers', 'active', 'approved'),
          ('checkout-p2', 'checkout-seller', 'Belt', 'active', 'approved'),
          ('checkout-p3', 'checkout-other', 'Shoes', 'active', 'approved'),
          ('checkout-p4', 'checkout-disabled', 'Hidden', 'active', 'approved'),
          ('checkout-p5', 'checkout-seller', 'Draft', 'draft', 'draft')
      `),
      db.prepare(`
        INSERT INTO product_variants (id, product_id, seller_id, sku, size, color, stock) VALUES
          ('checkout-trouser', 'checkout-p', 'checkout-seller', 'T1', '32/32', 'Blue', 4),
          ('checkout-belt', 'checkout-p2', 'checkout-seller', 'B1', 'M', 'Black', 2),
          ('checkout-cancel', 'checkout-p2', 'checkout-seller', 'B3', 'XL', 'Black', 2),
          ('checkout-fulfillment', 'checkout-p2', 'checkout-seller', 'B4', 'S', 'Black', 2),
          ('checkout-race', 'checkout-p', 'checkout-seller', 'T2', '30/32', 'Blue', 1),
          ('checkout-other-sku', 'checkout-p3', 'checkout-other', 'S1', 'M', 'Black', 1),
          ('checkout-empty', 'checkout-p2', 'checkout-seller', 'B2', 'L', 'Black', 0),
          ('checkout-hidden', 'checkout-p4', 'checkout-disabled', 'H1', 'M', 'Black', 1),
          ('checkout-draft', 'checkout-p5', 'checkout-seller', 'D1', 'M', 'Black', 1)
      `),
      db.prepare(`
        INSERT INTO variant_prices VALUES
          ('checkout-trouser', 'UZS', 25000), ('checkout-belt', 'UZS', 10000), ('checkout-cancel', 'UZS', 10000),
          ('checkout-fulfillment', 'UZS', 10000),
          ('checkout-race', 'UZS', 25000), ('checkout-empty', 'UZS', 10000),
          ('checkout-other-sku', 'UZS', 10000), ('checkout-hidden', 'UZS', 10000),
          ('checkout-draft', 'UZS', 10000)
      `),
      db.prepare("INSERT INTO product_media VALUES ('checkout-p2', 'private/belt.jpg', 0), ('checkout-p2', 'layle-media/denim-offers/comfort.webp', 1)"),
    ]);
  });

  function checkout(key, lines, session = buyer.session, changes = {}) {
    return dispatch(ordersPath, {
      method: 'POST',
      headers: { Origin: origin, Cookie: session, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ ...quote, ...changes, lines }),
    });
  }

  function stock(id) {
    return db.prepare('SELECT stock FROM product_variants WHERE id = ?').bind(id).first('stock');
  }

  function orderAction(id, action, session, source = origin) {
    return dispatch(ordersPath + '/' + id + '/' + action, {
      method: 'POST', headers: { Origin: source, Cookie: session },
    });
  }

  function sellerRequest(path, payload, session = seller.session, source = origin) {
    const headers = { Cookie: session, Origin: source };
    return dispatch('/api/v1/sellers/' + path, payload === undefined ? { headers } : {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  test('catalog shows market price and availability for active products and sellers', async () => {
    const response = await dispatch(catalogPath + '?country=UZ');
    assert.equal(response.status, 200);
    const { variants, nextAfter } = await response.json();
    assert.equal(nextAfter, null);
    assert.equal(variants.length, 7);
    assert.equal(variants.find((item) => item.variantId === trousers.variantId).unitPriceMinor, 25000);
    assert.deepEqual(variants.find((item) => item.variantId === 'checkout-empty'), {
      currency: 'UZS', name: 'Belt', variantId: 'checkout-empty', sellerId: 'checkout-seller',
      sku: 'B2', size: 'L', color: 'Black', inStock: false, unitPriceMinor: 10000,
      image: 'layle-media/denim-offers/comfort.webp', imageUrl: null,
    });
    assert.deepEqual((await (await dispatch(catalogPath + '?country=GB')).json()).variants, []);
    assert.equal((await dispatch(catalogPath + '?country=invalid')).status, 400);
    assert.deepEqual((await (await dispatch(catalogPath + '?country=UZ&after=checkout-race')).json())
      .variants.map((item) => item.variantId), [trousers.variantId]);
    assert.deepEqual(await (await dispatch('/api/v1/markets')).json(),
      { markets: [{ code: 'UZ', name: 'Uzbekistan', currency: 'UZS', minorDigits: 2 }] });
    const shops = await dispatch('/api/v1/sellers/mine', { headers: { Cookie: seller.session } });
    assert.deepEqual(await shops.json(), { sellers: [{ id: 'checkout-seller', name: 'Checkout Seller' }] });
    assert.equal((await dispatch('/api/v1/sellers/mine', { headers: { Cookie: buyer.session } })).status, 403);
  });

  test('checkout rejects unavailable or mismatched lines with no partial writes', async () => {
    const key = 'invalid-checkout-test';
    assert.equal((await checkout(key, [trousers], '')).status, 401);
    const invalid = await checkout(key, [trousers, trousers]);
    assert.equal(invalid.status, 400);
    assert.equal((await checkout('', [trousers])).status, 400);
    assert.equal((await checkout(key, [trousers, { ...belt, quantity: 3 }])).status, 409);
    assert.equal((await checkout(key, [{ ...trousers, unitPriceMinor: 1 }])).status, 409);
    assert.equal((await checkout(key, [trousers, { ...belt, variantId: 'checkout-other-sku' }])).status, 409);
    assert.equal((await checkout(key, [trousers], buyer.session, { country: 'GB' })).status, 409);
    assert.equal((await checkout(key, [trousers], buyer.session, { currency: 'USD' })).status, 409);
    assert.equal(await stock(trousers.variantId), 4);
    assert.equal(await stock(belt.variantId), 2);
    assert.equal(await db.prepare('SELECT count(*) AS n FROM orders WHERE buyer_id = ?').bind(buyer.id).first('n'), 0);
  });

  test('checkout and retry use immutable order snapshots and exactly one stock adjustment', async () => {
    const key = 'successful-checkout-test';
    const responses = await Promise.all([checkout(key, [trousers, belt]), checkout(key, [belt, trousers])]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
    const [order, replay] = await Promise.all(responses.map((response) => response.json()));
    assert.deepEqual(replay, order);
    assert.equal(order.subtotalMinor, 60000);
    assert.equal(order.status, 'pending');
    assert.equal(order.lines.find((line) => line.variantId === trousers.variantId).name, 'Trousers');
    assert.equal(await stock(trousers.variantId), 2);
    assert.equal(await stock(belt.variantId), 1);
    await db.batch([
      db.prepare("UPDATE products SET name = 'Renamed' WHERE id = 'checkout-p'"),
      db.prepare("UPDATE variant_prices SET amount_minor = 30000 WHERE variant_id = 'checkout-trouser'"),
    ]);
    assert.deepEqual(await (await checkout(key, [belt, trousers])).json(), order);
    const changed = await checkout(key, [{ ...trousers, unitPriceMinor: 30000 }, belt]);
    assert.equal(changed.status, 409);
    assert.deepEqual(await changed.json(), { error: 'idempotency_conflict' });
    assert.equal(await stock(trousers.variantId), 2);
  });

  test('order details respect role and ownership, and only the buyer can restore pending stock once', async () => {
    const key = 'cancellation-checkout-test';
    const line = { variantId: 'checkout-cancel', quantity: 2, unitPriceMinor: 10000 };
    const placed = await checkout(key, [line]);
    assert.equal(placed.status, 201);
    const createdOrder = await placed.json();
    const url = ordersPath + '/' + createdOrder.id;
    const detail = (session) => dispatch(url, { headers: { Cookie: session } });
    const cancel = (session) => dispatch(url + '/cancel', { method: 'POST', headers: { Origin: origin, Cookie: session } });
    assert.equal((await detail('')).status, 401);
    assert.equal((await detail(otherBuyer.session)).status, 404);
    assert.deepEqual(await (await detail(buyer.session)).json(), createdOrder);
    assert.deepEqual(await (await detail(seller.session)).json(), createdOrder);
    assert.equal((await cancel(seller.session)).status, 404);
    await db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'seller'").bind(seller.id).run();
    assert.equal((await detail(seller.session)).status, 404);
    await db.prepare("UPDATE orders SET status = 'confirmed' WHERE id = ?").bind(createdOrder.id).run();
    assert.equal((await cancel(buyer.session)).status, 409);
    assert.equal(await stock(line.variantId), 0);
    await db.prepare("UPDATE orders SET status = 'pending' WHERE id = ?").bind(createdOrder.id).run();

    const cancellations = await Promise.all([cancel(buyer.session), cancel(buyer.session)]);
    for (const result of cancellations) {
      assert.equal(result.status, 200);
      assert.equal((await result.json()).status, 'cancelled');
    }
    assert.equal(await stock(line.variantId), 2);
    assert.equal((await (await checkout(key, [line])).json()).status, 'cancelled');
    await db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'seller')").bind(seller.id).run();
  });

  test('account order lists are scoped to the buyer or owning seller', async () => {
    const key = 'seller-list-checkout-test';
    const placed = await checkout(key, [belt]);
    assert.equal(placed.status, 201);
    const { id, createdAt } = await placed.json();
    const otherStore = await checkout('other-seller-list-test', [{ ...belt, variantId: 'checkout-other-sku' }],
      buyer.session, { sellerId: 'checkout-other' });
    assert.equal(otherStore.status, 201);
    const otherOrder = await otherStore.json();
    const list = (session, search = '') => dispatch(ordersPath + search, { headers: { Cookie: session } });

    const buyerList = await (await list(buyer.session)).json();
    assert.ok(buyerList.orders.some((order) => order.id === id));
    assert.ok(buyerList.orders.some((order) => order.id === otherOrder.id));
    assert.equal(buyerList.nextBefore, null);
    assert.deepEqual((await (await list(otherBuyer.session)).json()).orders, []);
    assert.ok((await (await list(seller.session, '?sellerId=checkout-seller')).json()).orders.some((order) => order.id === id));
    assert.deepEqual((await (await list(seller.session, '?sellerId=checkout-other')).json()).orders, []);
    assert.equal((await dispatch(ordersPath + '/' + otherOrder.id, { headers: { Cookie: seller.session } })).status, 404);
    assert.equal((await list(otherBuyer.session, '?sellerId=checkout-seller')).status, 403);
    assert.equal((await list('', '?sellerId=checkout-seller')).status, 401);
    assert.equal((await list(buyer.session, '?before=invalid')).status, 400);
    assert.ok((await (await list(buyer.session, `?before=${createdAt}.${id}`)).json()).orders.every((order) => order.id !== id));
  });

  test('two buyers competing for the final item create only one order', async () => {
    const race = { variantId: 'checkout-race', quantity: 1, unitPriceMinor: 25000 };
    const results = await Promise.all([
      checkout('competing-checkout-key', [race], buyer.session),
      checkout('competing-checkout-key', [race], otherBuyer.session),
    ]);
    assert.deepEqual(results.map((response) => response.status).sort(), [201, 409]);
    assert.equal(await stock(race.variantId), 0);
    const count = await db.prepare("SELECT count(*) AS n FROM order_lines WHERE variant_id = 'checkout-race'").first('n');
    assert.equal(count, 1);
  });

  test('only the owning seller records tracking and the buyer confirms receipt', async () => {
    const placed = await checkout('seller-fulfillment-test', [fulfillment]);
    assert.equal(placed.status, 201);
    const order = await placed.json();
    const { id } = order;
    const confirm = (session = seller.session) => orderAction(id, 'confirm', session);
    const shipment = { shipmentCarrier: 'Sinov Kargo', trackingNumber: 'PACK-4200' };
    const ship = (body = shipment) => dispatch(ordersPath + '/' + id + '/ship', {
      method: 'POST', headers: { Origin: origin, Cookie: seller.session, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const receive = (session = buyer.session) => orderAction(id, 'receive', session);
    const detail = () => dispatch(ordersPath + '/' + id, { headers: { Cookie: buyer.session } });
    const reservedStock = await stock(fulfillment.variantId);

    assert.equal((await confirm('')).status, 401);
    assert.equal((await confirm(buyer.session)).status, 403);
    assert.equal((await orderAction(id, 'confirm', seller.session, 'https://other.example.test')).status, 403);
    await db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'seller')").bind(otherBuyer.id).run();
    try {
      assert.equal((await confirm(otherBuyer.session)).status, 404);
    } finally {
      await db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'seller'").bind(otherBuyer.id).run();
    }

    await db.prepare("UPDATE sellers SET status = 'suspended' WHERE id = 'checkout-seller'").run();
    try {
      assert.equal((await confirm()).status, 404);
    } finally {
      await db.prepare("UPDATE sellers SET status = 'active' WHERE id = 'checkout-seller'").run();
    }
    const premature = await ship();
    assert.equal(premature.status, 409);
    assert.deepEqual(await premature.json(), { error: 'order_status_conflict' });
    assert.equal((await (await detail()).json()).status, 'pending');
    assert.equal((await receive()).status, 409);

    const confirmed = await Promise.all([confirm(), confirm()]);
    for (const result of confirmed) {
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { ...order, status: 'confirmed' });
    }
    assert.equal((await orderAction(id, 'cancel', buyer.session)).status, 409);
    assert.equal((await ship({ shipmentCarrier: shipment.shipmentCarrier })).status, 400);
    assert.equal((await ship({ ...shipment, trackingNumber: 'https://fake.example/' })).status, 400);

    const deliveries = await Promise.all([ship(), ship()]);
    const shipped = [];
    for (const result of deliveries) {
      assert.equal(result.status, 200);
      shipped.push(await result.json());
    }
    assert.ok(shipped[0].shippedAt >= order.createdAt);
    assert.deepEqual(shipped[0], { ...order, ...shipment, status: 'shipped', shippedAt: shipped[0].shippedAt });
    assert.deepEqual(shipped[0], shipped[1]);
    assert.equal((await ship({ ...shipment, trackingNumber: 'REPLACEMENT' })).status, 409);
    assert.equal((await confirm()).status, 409);
    assert.deepEqual(await (await detail()).json(), shipped[0]);
    assert.equal((await receive('')).status, 401);
    assert.equal((await receive(otherBuyer.session)).status, 404);
    assert.equal((await receive(seller.session)).status, 404);
    const receipts = await Promise.all([receive(), receive()]);
    for (const result of receipts) assert.equal(result.status, 200);
    const received = await receipts[0].json();
    assert.ok(received.deliveredAt >= shipped[0].shippedAt);
    assert.deepEqual(received, { ...shipped[0], status: 'delivered', deliveredAt: received.deliveredAt });
    assert.deepEqual(await receipts[1].json(), received);
    assert.equal(await stock(fulfillment.variantId), reservedStock);
  });

  test('seller confirmation and buyer cancellation cannot both succeed', async () => {
    const available = await stock(fulfillment.variantId);
    const placed = await checkout('seller-cancellation-race', [fulfillment]);
    assert.equal(placed.status, 201);
    const { id } = await placed.json();
    const [confirmation, cancellation] = await Promise.all([
      orderAction(id, 'confirm', seller.session),
      orderAction(id, 'cancel', buyer.session),
    ]);
    assert.deepEqual([confirmation.status, cancellation.status].sort(), [200, 409]);
    const winner = confirmation.status === 200 ? 'confirmed' : 'cancelled';
    const final = await dispatch(ordersPath + '/' + id, { headers: { Cookie: buyer.session } });
    assert.equal((await final.json()).status, winner);
    assert.equal(await stock(fulfillment.variantId), winner === 'confirmed' ? available - 1 : available);
  });

  test('sellers manage prices and submit products for audited administration review', async () => {
    const products = 'checkout-seller/products';
    const draft = { id: crypto.randomUUID(), name: 'Yangi kurtka' };
    const product = products + '/' + draft.id;
    const variant = { id: crypto.randomUUID(), sku: 'J-NEW', size: '42', color: 'Ko‘k' };
    const pricePath = 'checkout-seller/variants/' + variant.id + '/price';
    assert.equal((await sellerRequest(products, draft, '')).status, 401);
    assert.equal((await sellerRequest(products, draft, buyer.session)).status, 403);
    assert.equal((await sellerRequest(products, draft, seller.session, 'https://other.example.test')).status, 403);
    assert.equal((await sellerRequest('checkout-other/products', draft)).status, 404);
    assert.equal((await sellerRequest('checkout-disabled/products', draft)).status, 404);
    assert.equal((await sellerRequest(products, { ...draft, name: '  ' })).status, 400);

    const created = await sellerRequest(products, draft);
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), {
      ...draft, status: 'draft', moderationState: 'draft', moderationVersion: 0, hasPhoto: 0, reviewReason: null,
    });
    assert.equal((await sellerRequest(products, draft)).status, 200);
    const listing = await (await sellerRequest(products)).json();
    assert.equal(listing.products.filter(({ id }) => id === draft.id).length, 1);
    assert.equal((await sellerRequest(products + '?after=bad/cursor')).status, 400);
    const publish = { name: draft.name, status: 'active', expectedName: draft.name, expectedStatus: 'draft', expectedModerationVersion: 0 };
    const missingPrice = await sellerRequest(product, publish);
    assert.equal(missingPrice.status, 409);
    assert.deepEqual(await missingPrice.json(), { error: 'product_needs_price' });

    assert.equal((await sellerRequest(product + '/variants', variant)).status, 201);
    assert.equal((await sellerRequest(product + '/variants', variant)).status, 200);
    assert.equal((await sellerRequest(product + '/variants', { ...variant, id: crypto.randomUUID(), size: '43' })).status, 409);
    assert.equal((await sellerRequest(product + '/variants', { ...variant, id: crypto.randomUUID(), sku: 'J-OTHER' })).status, 409);
    assert.equal((await sellerRequest('checkout-seller/variants/checkout-other-sku/price', {
      currency: 'UZS', amountMinor: 10, expectedAmountMinor: null,
    })).status, 404);
    const uzs = { currency: 'UZS', amountMinor: 19550, expectedAmountMinor: null };
    assert.equal((await sellerRequest(pricePath, { ...uzs, currency: 'ZZZ' })).status, 400);
    assert.equal((await sellerRequest(pricePath, { ...uzs, amountMinor: 1.25 })).status, 400);
    assert.equal((await sellerRequest(pricePath, uzs)).status, 200);
    const stalePrice = await sellerRequest(pricePath, { ...uzs, amountMinor: 20550 });
    assert.deepEqual(await stalePrice.json(), { error: 'price_changed' });
    assert.equal(stalePrice.status, 409);
    assert.equal((await sellerRequest(pricePath, { ...uzs, amountMinor: 20550, expectedAmountMinor: 19550 })).status, 200);
    assert.equal((await sellerRequest(pricePath, { currency: 'TRY', amountMinor: 750, expectedAmountMinor: null })).status, 200);

    const storefrontItem = async () => (await (await dispatch(catalogPath + '?country=UZ')).json())
      .variants.find(({ variantId }) => variantId === variant.id);
    assert.equal(await storefrontItem(), undefined);

    const image = '/api/v1/sellers/' + product + '/image';
    const publicImage = '/media/products/' + draft.id;
    const upload = (body, type = 'image/png', session = seller.session) => dispatch(image, {
      method: 'POST', headers: { Origin: origin, Cookie: session, 'Content-Type': type }, body,
    });
    const sellerImage = () => dispatch(image, { headers: { Cookie: seller.session } });
    const media = await mf.getR2Bucket('MEDIA');
    assert.equal((await upload(png, 'image/png', buyer.session)).status, 403);
    assert.equal((await upload('<svg/>', 'image/svg+xml')).status, 415);
    assert.equal((await upload('<html>')).status, 400);
    const oversized = await worker.fetch(new Request(origin + image, {
      method: 'POST', headers: { Origin: origin, Cookie: seller.session, 'Content-Type': 'image/png' },
      body: Buffer.alloc(2 * 1024 * 1024 + 1),
    }), { APP_ORIGIN: origin, DB: db, MEDIA: media });
    assert.equal(oversized.status, 413);
    assert.equal((await upload(jpeg, 'image/jpeg')).status, 201);
    assert.equal((await sellerImage()).headers.get('Content-Type'), 'image/jpeg');
    const photoKey = () => db.prepare('SELECT photo_key FROM products WHERE id = ?').bind(draft.id).first('photo_key');
    const previousKey = await photoKey();
    assert.equal((await upload(png)).status, 201);
    assert.notEqual(await photoKey(), previousKey);
    await db.prepare('UPDATE product_photo_uploads SET created_at = unixepoch() - 1000 WHERE product_id = ?')
      .bind(draft.id).run();
    await worker.scheduled({}, { DB: db, MEDIA: media });
    assert.equal(await media.head(previousKey), null);
    assert.ok(await media.head(await photoKey()));
    assert.equal((await dispatch(publicImage)).status, 404);
    assert.equal((await dispatch(image)).status, 401);
    assert.deepEqual(Buffer.from(await (await sellerImage()).arrayBuffer()), png);

    const submitted = await sellerRequest(product, publish);
    assert.equal(submitted.status, 200);
    const submittedProduct = await submitted.json();
    assert.equal(submittedProduct.moderationState, 'pending');
    assert.equal((await sellerRequest(product, publish)).status, 200);
    assert.equal(await storefrontItem(), undefined);
    assert.equal((await upload(png)).status, 404);
    assert.equal((await sellerRequest(product + '/variants', {
      ...variant, id: crypto.randomUUID(), sku: 'J-FROZEN', size: '46',
    })).status, 409);

    const adminPath = '/api/v1/admin/products/' + draft.id;
    const adminGet = (path, session = admin.session) => dispatch(path, { headers: { Cookie: session } });
    const review = (decision, moderationVersion, reason = '', session = admin.session) => dispatch(adminPath + '/review', {
      method: 'POST', headers: { Origin: origin, Cookie: session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, moderationVersion, reason }),
    });
    assert.equal((await adminGet('/api/v1/admin/products', seller.session)).status, 403);
    assert.equal((await review('approved', submittedProduct.moderationVersion, '', seller.session)).status, 403);
    const queue = await (await adminGet('/api/v1/admin/products')).json();
    assert.ok(queue.products.some(({ id, hasPhoto }) => id === draft.id && hasPhoto));
    assert.equal((await (await adminGet(adminPath)).json()).variants[0].sku, variant.sku);
    assert.equal((await adminGet(adminPath + '/image')).status, 200);
    const adminToken = await sha256(admin.session.slice(authCookie.length + 1));
    await db.prepare('UPDATE auth_sessions SET expires_at = expires_at - 601 WHERE token_hash = ?').bind(adminToken).run();
    try {
      const staleSession = await review('approved', submittedProduct.moderationVersion);
      assert.equal(staleSession.status, 403);
      assert.deepEqual(await staleSession.json(), { error: 'reauthentication_required' });
    } finally {
      await db.prepare('UPDATE auth_sessions SET expires_at = expires_at + 601 WHERE token_hash = ?').bind(adminToken).run();
    }
    assert.equal((await review('rejected', submittedProduct.moderationVersion)).status, 400);
    const reason = 'Rasmni tekshirib qayta yuboring.';
    assert.equal((await review('rejected', submittedProduct.moderationVersion, reason)).status, 200);
    const rejected = (await (await sellerRequest(product)).json()).product;
    assert.equal(rejected.reviewReason, reason);
    assert.equal((await dispatch(publicImage)).status, 404);
    const resubmit = await sellerRequest(product, { ...publish, expectedModerationVersion: rejected.moderationVersion });
    assert.equal(resubmit.status, 200);
    const pendingAgain = await resubmit.json();
    assert.equal((await review('approved', submittedProduct.moderationVersion)).status, 409);
    const decisions = await Promise.all([
      review('approved', pendingAgain.moderationVersion), review('approved', pendingAgain.moderationVersion),
    ]);
    assert.deepEqual(decisions.map(({ status }) => status).sort(), [200, 409]);
    assert.equal(await db.prepare('SELECT count(*) AS n FROM product_reviews WHERE product_id = ?').bind(draft.id).first('n'), 2);
    assert.equal((await storefrontItem()).unitPriceMinor, 20550);
    assert.equal((await storefrontItem()).imageUrl, publicImage);
    const photo = await dispatch(publicImage);
    assert.equal(photo.headers.get('Content-Type'), 'image/png');
    assert.equal(photo.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), png);
    const details = await (await sellerRequest(product)).json();
    assert.deepEqual(details.variants, [{
      ...variant, stock: 0, stockVersion: 0, prices: [
        { currency: 'TRY', amountMinor: 750 }, { currency: 'UZS', amountMinor: 20550 },
      ],
    }]);
    assert.equal((await sellerRequest(product, {
      name: draft.name, status: 'archived', expectedName: draft.name, expectedStatus: 'active',
      expectedModerationVersion: pendingAgain.moderationVersion,
    })).status, 200);
    assert.equal(await storefrontItem(), undefined);
    assert.equal((await dispatch(publicImage)).status, 404);
    assert.equal((await sellerRequest(product, publish)).status, 409);
  });

  test('stock edits reject stale versions even after checkout returns stock to the same quantity', async () => {
    const products = 'checkout-seller/products/checkout-p2';
    const path = 'checkout-seller/variants/checkout-cancel/stock';
    async function inventory() {
      const { variants } = await (await sellerRequest(products)).json();
      return variants.find(({ id }) => id === 'checkout-cancel');
    }
    const original = await inventory();
    const patch = { stock: original.stock + 1, expectedVersion: original.stockVersion };
    assert.equal((await sellerRequest(path, { ...patch, stock: -1 })).status, 400);
    const edits = await Promise.all([sellerRequest(path, patch), sellerRequest(path, patch)]);
    assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409]);
    const placed = await checkout('stale-stock-version-test', [{ ...belt, variantId: original.id }]);
    assert.equal(placed.status, 201);
    const { id } = await placed.json();
    const reserved = await inventory();
    assert.equal(reserved.stock, original.stock);
    assert.equal(reserved.stockVersion, original.stockVersion + 2);
    const retry = await sellerRequest(path, patch);
    assert.equal(retry.status, 409);
    assert.deepEqual(await retry.json(), { error: 'stock_changed' });
    assert.equal((await inventory()).stock, original.stock);
    assert.equal((await orderAction(id, 'cancel', buyer.session)).status, 200);
    const restored = await inventory();
    assert.equal(restored.stock, patch.stock);
    assert.equal(restored.stockVersion, original.stockVersion + 3);
    assert.equal((await sellerRequest(path, { stock: original.stock, expectedVersion: restored.stockVersion })).status, 200);
  });

  test('market reservation deadlines are snapshotted and cron restores only expired pending orders', async () => {
    const settings = '/api/v1/admin/order-reservations';
    const getSettings = (session) => dispatch(settings, { headers: { Cookie: session } });
    const save = (expectedMinutes, reservationMinutes, session = admin.session) => dispatch(settings, {
      method: 'POST', headers: { Origin: origin, Cookie: session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ country: 'UZ', expectedMinutes, reservationMinutes }),
    });
    assert.equal((await getSettings(seller.session)).status, 403);
    assert.equal((await save(null, 30, seller.session)).status, 403);
    assert.equal((await save(null, 10081)).status, 400);
    const { markets } = await (await getSettings(admin.session)).json();
    assert.equal(markets.find(({ country }) => country === 'UZ').reservationMinutes, null);
    assert.equal((await save(null, 30)).status, 200);
    assert.equal((await save(null, 60)).status, 409);

    const item = { ...trousers, quantity: 1, unitPriceMinor: 30000 };
    const before = await stock(item.variantId);
    const place = async (key) => {
      const result = await checkout(key, [item]);
      assert.equal(result.status, 201);
      return result.json();
    };
    const due = await place('due-reservation-order');
    assert.equal(due.pendingExpiresAt - due.createdAt, 1800);
    assert.equal((await save(30, 45)).status, 200);
    const replay = await checkout('due-reservation-order', [item]);
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).pendingExpiresAt, due.pendingExpiresAt);
    const confirmed = await place('confirmed-reservation-order');
    assert.equal(confirmed.pendingExpiresAt - confirmed.createdAt, 2700);
    assert.equal((await orderAction(confirmed.id, 'confirm', seller.session)).status, 200);
    await db.prepare('UPDATE orders SET pending_expires_at = 1 WHERE id IN (?, ?)').bind(due.id, confirmed.id).run();
    assert.equal((await orderAction(due.id, 'confirm', seller.session)).status, 409);

    const media = await mf.getR2Bucket('MEDIA');
    const tick = () => worker.scheduled({}, { DB: db, MEDIA: media });
    await Promise.all([tick(), tick()]);
    const find = async (id) => (await dispatch(ordersPath + '/' + id, { headers: { Cookie: buyer.session } })).json();
    const expired = await find(due.id);
    assert.equal(expired.status, 'cancelled');
    assert.equal(expired.cancellationReason, 'expired');
    assert.equal((await find(confirmed.id)).status, 'confirmed');
    assert.equal(await stock(item.variantId), before - 1);
    assert.equal((await orderAction(due.id, 'cancel', buyer.session)).status, 200);
    assert.equal(await stock(item.variantId), before - 1);
    assert.deepEqual(await db.prepare(`
      SELECT status, pending_expires_at FROM orders WHERE idempotency_key = 'successful-checkout-test'
    `).first(), { status: 'pending', pending_expires_at: null });
    assert.equal((await save(45, null)).status, 200);
  });

  test('browser connects email sign-in, checkout and buyer/seller order actions', {
    skip: !process.env.CHROMIUM_EXECUTABLE,
  }, async (t) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    t.after(() => browser.close());
    const buyerPage = await browser.newPage({ viewport: { width: 390, height: 840 } });
    buyerPage.setDefaultTimeout(6000);
    const errors = [];
    buyerPage.on('pageerror', (error) => errors.push(error.message));
    let dropCheckoutResponse = true;
    async function linkWorker(page) {
      await page.route(origin + '/**', async (route) => {
        const incoming = route.request();
        const response = await mf.dispatchFetch(incoming.url(), {
          method: incoming.method(),
          headers: await incoming.allHeaders(),
          body: incoming.postDataBuffer() ?? undefined,
        });
        if (dropCheckoutResponse && incoming.method() === 'POST' &&
            new URL(incoming.url()).pathname === ordersPath && response.status === 201) {
          dropCheckoutResponse = false;
          await response.body?.cancel();
          await route.abort('failed');
          return;
        }
        const headers = Object.fromEntries(response.headers);
        for (const header of ['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie']) delete headers[header];
        const cookies = response.headers.getSetCookie();
        if (cookies.length) headers['set-cookie'] = cookies.join('\n');
        await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
      });
    }
    await linkWorker(buyerPage);
    await buyerPage.goto(origin + '/shop');
    const product = buyerPage.getByRole('article').filter({
      has: buyerPage.getByText('XL · Black', { exact: true }),
    });
    await product.getByRole('button', { name: 'Savatchaga qo‘shish' }).click();
    await buyerPage.getByRole('button', { name: 'Buyurtma berish' }).click();
    await buyerPage.getByRole('link', { name: 'Buyurtma uchun hisobingizga kiring.' }).click();
    const email = 'browser-checkout@example.test';
    await buyerPage.getByLabel('Email', { exact: true }).fill(email);
    await buyerPage.getByRole('button', { name: 'Kod va havola yuborish' }).click();
    const mail = await until(() => inbox.find((item) => item.to === email), Boolean);
    await buyerPage.goto(mail.verificationUrl);
    await buyerPage.getByRole('button', { name: 'Kirishni tasdiqlash' }).click();
    await buyerPage.getByRole('link', { name: 'Kabinetga o‘tish' }).click();
    await buyerPage.getByText(email).waitFor();
    await buyerPage.getByRole('navigation').getByRole('link', { name: 'Do‘kon' }).click();
    await buyerPage.getByRole('button', { name: 'Buyurtma berish' }).click();
    await buyerPage.getByText('Javob kelmadi. Shu buyurtmani qayta tekshiring.').waitFor();
    await buyerPage.reload();
    await buyerPage.getByRole('button', { name: 'Buyurtmani qayta tekshirish' }).click();
    assert.equal(await stock('checkout-cancel'), 1);
    await buyerPage.getByRole('link', { name: 'Buyurtmani kabinetda ko‘rish' }).click();
    await buyerPage.getByRole('button', { name: 'Tafsilotlar' }).click();
    await buyerPage.getByRole('button', { name: 'Buyurtmani bekor qilish' }).click();
    await buyerPage.getByText('Buyurtma bekor qilindi.').waitFor();
    assert.equal(await stock('checkout-cancel'), 2);
    await buyerPage.getByRole('button', { name: 'Chiqish' }).click();
    await buyerPage.getByRole('link', { name: 'Email orqali kirish' }).click();
    const codeEmail = 'browser-code@example.test';
    await buyerPage.getByLabel('Email', { exact: true }).fill(codeEmail);
    await buyerPage.getByRole('button', { name: 'Kod va havola yuborish' }).click();
    await buyerPage.getByText('Emailingizni tekshiring va yangi xatdagi 8 xonali kodni quyida kiriting.').waitFor();
    assert.equal(await buyerPage.getByLabel('Hisob manzili').inputValue(), codeEmail);
    const codeMail = await until(() => inbox.find((item) => item.to === codeEmail), Boolean);
    const codePage = await browser.newPage({ viewport: { width: 390, height: 840 } });
    codePage.setDefaultTimeout(6000);
    await linkWorker(codePage);
    await codePage.goto(codeMail.verificationUrl);
    await codePage.getByRole('button', { name: 'Kirishni tasdiqlash' }).click();
    await codePage.getByText('Havola yaroqsiz yoki boshqa brauzer uchun. Emaildagi kod bilan kiring.').waitFor();
    await codePage.getByRole('link', { name: 'Emaildagi kod bilan kirish' }).click();
    await codePage.getByLabel('Hisob manzili').fill(codeEmail);
    await codePage.getByLabel('Kirish kodi').fill(codeMail.code);
    await codePage.getByRole('button', { name: 'Kod bilan kirish' }).click();
    await codePage.waitForURL(origin + '/account');
    await codePage.getByText(codeEmail).waitFor();
    await codePage.getByRole('navigation').getByRole('link', { name: 'Do‘kon' }).click();
    const secondProduct = codePage.getByRole('article').filter({
      has: codePage.getByText('XL · Black', { exact: true }),
    });
    await secondProduct.getByRole('button', { name: 'Savatchaga qo‘shish' }).click();
    await codePage.getByRole('button', { name: 'Buyurtma berish' }).click();
    await codePage.getByRole('link', { name: 'Buyurtmani kabinetda ko‘rish' }).click();
    const buyerOrder = codePage.locator('#buyer-orders').getByRole('article');
    const orderLabel = await buyerOrder.getByRole('heading').innerText();
    assert.deepEqual(errors, []);

    const sellerPage = await browser.newPage();
    sellerPage.setDefaultTimeout(6000);
    await linkWorker(sellerPage);
    await sellerPage.context().addCookies([{
      name: authCookie, value: seller.session.slice(authCookie.length + 1), url: origin,
      httpOnly: true, secure: true, sameSite: 'Strict',
    }]);
    await sellerPage.goto(origin + '/account');
    const sellerArea = sellerPage.locator('#seller-orders');
    await sellerPage.locator('#seller').getByRole('option', { name: 'Checkout Seller' }).waitFor({ state: 'attached' });
    await sellerArea.getByRole('article').filter({ hasText: 'Bekor qilingan' }).first().getByRole('button', { name: 'Tafsilotlar' }).click();
    await sellerArea.getByText('Mahsulotlar jami', { exact: false }).waitFor();
    assert.equal(await sellerArea.getByRole('button', { name: 'Buyurtmani bekor qilish' }).count(), 0);

    const sellerOrder = sellerArea.getByRole('article').filter({
      has: sellerPage.getByRole('heading', { name: orderLabel, exact: true }),
    });
    await sellerOrder.getByRole('button', { name: 'Tafsilotlar' }).click();
    assert.equal(await sellerOrder.getByRole('button', { name: 'Jo‘natilgan deb belgilash' }).count(), 0);
    await sellerOrder.getByRole('button', { name: 'Buyurtmani tasdiqlash' }).click();
    await sellerOrder.getByText('Tasdiqlangan', { exact: true }).waitFor();
    await sellerOrder.getByLabel('Kargo kompaniyasi').fill('Sinov Kargo');
    await sellerOrder.getByLabel('Kuzatuv raqami').fill('WEB-100');
    await sellerOrder.getByRole('button', { name: 'Jo‘natilgan deb belgilash' }).click();
    await sellerOrder.getByText('Jo‘natilgan', { exact: true }).waitFor();

    await codePage.reload();
    await buyerOrder.getByText('Jo‘natilgan', { exact: true }).waitFor();
    await buyerOrder.getByRole('button', { name: 'Tafsilotlar' }).click();
    await buyerOrder.getByText('Mahsulotlar jami', { exact: false }).waitFor();
    await buyerOrder.getByText('Sinov Kargo · Kuzatuv raqami WEB-100', { exact: true }).waitFor();
    assert.equal(await buyerOrder.getByRole('button', { name: 'Buyurtmani bekor qilish' }).count(), 0);
    await buyerOrder.getByRole('button', { name: 'Qabul qilganimni tasdiqlash' }).click();
    await buyerOrder.getByText('Yetkazilgan', { exact: true }).waitFor();

    const catalogArea = sellerPage.locator('#seller-catalog');
    const name = 'Browser katalog kurtkasi';
    await catalogArea.getByLabel('Yangi mahsulot nomi').fill(name);
    await catalogArea.getByRole('button', { name: 'Mahsulot qo‘shish' }).click();
    const editable = catalogArea.locator('details').filter({ hasText: name });
    await editable.getByLabel('SKU').fill('BROWSER-COAT-1');
    await editable.getByLabel('Razmer').fill('XXL');
    await editable.getByLabel('Rang').fill('Yashil');
    await editable.getByRole('button', { name: 'Variant qo‘shish' }).click();
    await editable.getByLabel('Narx valyutasi').selectOption('UZS');
    await editable.getByLabel('Narx', { exact: true }).fill('199,50');
    await editable.getByRole('button', { name: 'Narxni saqlash' }).click();
    await editable.getByText('Narx saqlandi.').waitFor();
    await editable.getByLabel('Sotuvga mavjud qoldiq').fill('3');
    await editable.getByRole('button', { name: 'Qoldiqni saqlash' }).click();
    await editable.getByText('Qoldiq saqlandi.').waitFor();
    await editable.getByLabel('Mahsulot rasmi').setInputFiles({ name: 'product.png', mimeType: 'image/png', buffer: png });
    await editable.getByRole('button', { name: 'Rasmni yuklash' }).click();
    await editable.getByText('Rasm saqlandi.').waitFor();
    await editable.getByLabel('Mahsulot holati').selectOption('active');
    await editable.getByRole('button', { name: 'Mahsulotni saqlash' }).click();
    await editable.getByText(name + ' · Ko‘rib chiqilmoqda', { exact: true }).waitFor();
    const adminPage = await browser.newPage();
    adminPage.setDefaultTimeout(6000);
    await linkWorker(adminPage);
    await adminPage.context().addCookies([{
      name: authCookie, value: admin.session.slice(authCookie.length + 1), url: origin,
      httpOnly: true, secure: true, sameSite: 'Strict',
    }]);
    await adminPage.goto(origin + '/account');
    const card = adminPage.locator('#admin-catalog').getByRole('article').filter({ hasText: name });
    await card.getByRole('button', { name: 'Ko‘rib chiqish' }).click();
    await card.getByText('BROWSER-COAT-1 · XXL · Yashil', { exact: true }).waitFor();
    await card.getByRole('img', { name }).waitFor();
    await card.getByRole('button', { name: 'Tasdiqlash', exact: true }).click();
    await adminPage.getByText('Mahsulot tasdiqlandi.').waitFor();
    await codePage.goto(origin + '/shop');
    const newProduct = codePage.getByRole('article').filter({ hasText: name });
    await newProduct.getByRole('button', { name: 'Savatchaga qo‘shish' }).waitFor();
    await newProduct.getByText('XXL · Yashil', { exact: true }).waitFor();
    const picture = newProduct.getByRole('img', { name });
    await picture.scrollIntoViewIfNeeded();
    await codePage.waitForFunction((alt) => Array.from(document.images).some((image) => image.alt === alt && image.naturalWidth === 1), name);
    const reservations = adminPage.locator('#admin-reservations');
    await reservations.getByLabel('Savdo bozori').selectOption('UZ');
    await reservations.getByLabel('Band qilish muddati (daqiqa)').fill('45');
    await reservations.getByRole('button', { name: 'Muddatni saqlash' }).click();
    await reservations.getByText('Muddat sozlamasi saqlandi.').waitFor();
    await newProduct.getByRole('button', { name: 'Savatchaga qo‘shish' }).click();
    await codePage.getByRole('button', { name: 'Buyurtma berish' }).click();
    await codePage.getByRole('link', { name: 'Buyurtmani kabinetda ko‘rish' }).click();
    await codePage.getByText(/^Band qilish muddati /).waitFor();
  });
});
