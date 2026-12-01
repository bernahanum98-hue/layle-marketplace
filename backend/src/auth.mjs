import { empty, HttpError, json, readJson } from './http.mjs';

const loginCookie = '__Host-layle-login';
const sessionCookie = '__Host-layle-session';
const linkLifetime = 15 * 60;
const sessionLifetime = 7 * 24 * 60 * 60;
const rateWindow = 15 * 60;
const tokenFormat = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

const nowSeconds = () => Math.floor(Date.now() / 1000);
const hex = (data) => Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('');
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (value) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));

function cookie(request, name) {
  for (const item of (request.headers.get('Cookie') ?? '').split(';')) {
    const part = item.trim();
    if (part.startsWith(name + '=')) {
      const value = part.slice(name.length + 1);
      return tokenFormat.test(value) ? value : null;
    }
  }
  return null;
}

function setCookie(name, value, lifetime) {
  return `${name}=${value}; Path=/; Max-Age=${lifetime}; Secure; HttpOnly; SameSite=Strict`;
}

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > 254) return null;
  const email = value.trim().toLowerCase();
  const [local, domain, extra] = email.split('@');
  if (extra !== undefined || !domain?.includes('.') || !local || local.length > 64 ||
      !/^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*$/.test(local)) return null;
  if (!domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return email;
}

async function rateKey(env, scope, value, bucket) {
  if (!tokenFormat.test(env.AUTH_RATE_KEY ?? '')) throw new HttpError(503, 'sign_in_unavailable');
  const secret = Uint8Array.from(env.AUTH_RATE_KEY.match(/../g), (pair) => parseInt(pair, 16));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify([scope, value, bucket])))));
}

async function withinLimit(env, scope, value, limit, now) {
  const bucket = Math.floor(now / rateWindow);
  const key = await rateKey(env, scope, value, bucket);
  const row = await env.DB.prepare(`
    INSERT INTO auth_rate_limits (key, hits, expires_at) VALUES (?, 1, ?)
    ON CONFLICT (key) DO UPDATE SET hits = hits + 1 WHERE hits < ?
    RETURNING hits
  `).bind(key, (bucket + 1) * rateWindow, limit).first();
  return row !== null;
}

async function checkIp(request, env, scope, limit, now) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await withinLimit(env, scope, ip, limit, now))) {
    throw new HttpError(429, 'rate_limit', { 'Retry-After': String(rateWindow - now % rateWindow) });
  }
}

async function sendLink(env, email, token, origin, stagingFrom, stagingResendKey) {
  const verificationUrl = new URL('/auth/verify', origin);
  verificationUrl.hash = token;
  const stagingMessage = {
    to: email,
    subject: 'LAYLE SHOP · Kirishni tasdiqlash',
    text: [
      'LAYLE SHOP sinov hisobiga kirish uchun havolani so‘rov yuborilgan brauzerda oching.',
      verificationUrl.href,
      `Havola ${linkLifetime / 60} daqiqa amal qiladi. So‘rovni siz yubormagan bo‘lsangiz, xatni e’tiborsiz qoldiring.`,
    ].join('\n\n'),
  };
  try {
    if (stagingFrom) {
      await env.STAGING_EMAIL.send({ ...stagingMessage, from: stagingFrom });
      return;
    }
    const response = stagingResendKey
      ? await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + stagingResendKey,
          },
          body: JSON.stringify({ ...stagingMessage, from: 'LAYLE SHOP <onboarding@resend.dev>' }),
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        })
      : await env.AUTH_EMAIL.fetch('https://auth-email.internal/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to: email, verificationUrl: verificationUrl.href, expiresIn: linkLifetime }),
          signal: AbortSignal.timeout(5000),
        });
    await response.body?.cancel();
    if (response.ok) return;
  } catch {
    // The adapter may include recipient details in its errors.
  }
  console.error('auth_email_delivery_failed');
  await env.DB.prepare('DELETE FROM email_challenges WHERE token_hash = ?').bind(await sha256(token)).run();
}

export async function requestLink(request, env, ctx, origin) {
  // The first staging deployment saved this secret under the shortened name.
  const stagingResendKey = env.STAGING_RESEND_API_KEY || env.STAGIN_RESEND_API_KEY;
  const staging = Boolean(env.STAGING_EMAIL || stagingResendKey);
  const stagingFrom = env.STAGING_EMAIL ? normalizeEmail(env.STAGING_EMAIL_FROM) : null;
  const stagingTo = staging ? normalizeEmail(env.STAGING_EMAIL_TO) : null;
  if ((env.STAGING_EMAIL && !stagingFrom) || (staging && !stagingTo) || (!staging && !env.AUTH_EMAIL)) {
    throw new HttpError(503, 'sign_in_unavailable');
  }
  const now = nowSeconds();
  await checkIp(request, env, 'request-ip', 20, now);
  const { email: candidate } = await readJson(request);
  const email = normalizeEmail(candidate);
  if (!email) throw new HttpError(400, 'invalid_email');

  const browser = cookie(request, loginCookie) ?? randomToken();
  if ((!staging || email === stagingTo) && await withinLimit(env, 'request-email', email, 3, now)) {
    const token = randomToken();
    await env.DB.prepare(`
      INSERT INTO email_challenges (token_hash, browser_hash, email, expires_at)
      VALUES (?, ?, ?, ?)
    `).bind(await sha256(token), await sha256(browser), email, nowSeconds() + linkLifetime).run();
    ctx.waitUntil(sendLink(env, email, token, origin, stagingFrom, stagingResendKey)
      .catch(() => console.error('auth_email_cleanup_failed')));
  }
  return empty(202, { 'Set-Cookie': setCookie(loginCookie, browser, linkLifetime) });
}

export async function verifyLink(request, env) {
  const now = nowSeconds();
  await checkIp(request, env, 'verify-ip', 30, now);
  const { token } = await readJson(request);
  const browser = cookie(request, loginCookie);
  if (typeof token !== 'string' || !tokenFormat.test(token) || !browser) {
    throw new HttpError(400, 'invalid_link');
  }

  const challenge = await env.DB.prepare(`
    DELETE FROM email_challenges
    WHERE token_hash = ? AND browser_hash = ? AND expires_at > unixepoch()
    RETURNING email
  `).bind(await sha256(token), await sha256(browser)).first();
  if (!challenge) throw new HttpError(400, 'invalid_link');

  const db = env.DB;
  const userId = crypto.randomUUID();
  const session = randomToken();
  const previousSession = cookie(request, sessionCookie);
  const results = await db.batch([
    db.prepare('INSERT INTO users (id, verified_email) VALUES (?, ?) ON CONFLICT (verified_email) DO NOTHING')
      .bind(userId, challenge.email),
    db.prepare("INSERT INTO user_roles (user_id, role) SELECT id, 'buyer' FROM users WHERE id = ?")
      .bind(userId),
    db.prepare(`
      DELETE FROM auth_sessions WHERE token_hash = ?
        AND EXISTS (SELECT 1 FROM users WHERE verified_email = ? AND status = 'active')
    `).bind(previousSession ? await sha256(previousSession) : '', challenge.email),
    db.prepare(`
      INSERT INTO auth_sessions (token_hash, user_id, expires_at)
      SELECT ?, id, ? FROM users WHERE verified_email = ? AND status = 'active'
    `).bind(await sha256(session), nowSeconds() + sessionLifetime, challenge.email),
  ]);
  if (results[3].meta.changes !== 1) throw new HttpError(400, 'invalid_link');

  const headers = new Headers();
  headers.append('Set-Cookie', setCookie(sessionCookie, session, sessionLifetime));
  headers.append('Set-Cookie', setCookie(loginCookie, '', 0));
  return empty(204, headers);
}

export async function authenticatedUser(request, env) {
  const token = cookie(request, sessionCookie);
  if (!token) throw new HttpError(401, 'sign_in_required');

  const { results } = await env.DB.prepare(`
    SELECT users.id, users.verified_email AS email, user_roles.role
    FROM auth_sessions
    JOIN users ON users.id = auth_sessions.user_id
    LEFT JOIN user_roles ON user_roles.user_id = users.id
    WHERE token_hash = ? AND expires_at > ? AND users.status = 'active'
    ORDER BY user_roles.role
  `).bind(await sha256(token), nowSeconds()).all();
  if (!results.length) throw new HttpError(401, 'sign_in_required');

  const { id, email } = results[0];
  return { id, email, roles: results.map((row) => row.role).filter(Boolean) };
}

export async function currentUser(request, env) {
  return json(await authenticatedUser(request, env));
}

export async function signOut(request, env) {
  const token = cookie(request, sessionCookie);
  if (token) await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  const headers = new Headers();
  headers.append('Set-Cookie', setCookie(sessionCookie, '', 0));
  headers.append('Set-Cookie', setCookie(loginCookie, '', 0));
  return empty(204, headers);
}

export async function pruneAuth(db) {
  const now = nowSeconds();
  await db.batch([
    db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM email_challenges WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM auth_rate_limits WHERE expires_at <= ?').bind(now),
  ]);
}
