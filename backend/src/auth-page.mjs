import { randomToken } from './auth.mjs';
import { securityHeaders } from './http.mjs';

const signInScript = `
  const form = document.querySelector('form');
  const status = document.querySelector('[role="status"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const result = await fetch('/api/v1/auth/email/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.elements.email.value }),
      });
      const messages = {
        202: 'Emailingizni tekshiring. Havolani shu brauzerda oching.',
        400: 'Email manzilini tekshiring.',
        429: 'So‘rovlar juda ko‘p. Birozdan keyin qayta urinib ko‘ring.',
      };
      status.textContent = messages[result.status] ?? 'Kirish xizmati hozir mavjud emas.';
    } catch {
      status.textContent = 'Tarmoq bilan aloqa uzildi. Qayta urinib ko‘ring.';
    } finally {
      button.disabled = false;
    }
  });
`;

const verifyScript = `
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  const button = document.querySelector('button');
  const status = document.querySelector('[role="status"]');
  if (/^[a-f0-9]{64}$/.test(token)) button.disabled = false;
  else status.textContent = 'Yaroqli kirish havolasi kerak.';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const result = await fetch('/api/v1/auth/email/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      if (result.ok) {
        status.textContent = 'Hisobingizga kirdingiz.';
        document.querySelector('#account-link').hidden = false;
      }
      else if (result.status === 400) status.textContent = 'Havola yaroqsiz yoki boshqa brauzer uchun. Yangi havola so‘rang.';
      else status.textContent = 'Kirish amalga oshmadi. Yangi havola so‘rang.';
    } catch {
      status.textContent = 'Tarmoq bilan aloqa uzildi. Yangi havola so‘rang.';
    }
  });
`;

export function authPage(verify) {
  const nonce = randomToken();
  const title = verify ? 'Email orqali kirishni tasdiqlash' : 'Email orqali kirish';
  const form = verify
    ? '<button type="button" disabled>Kirishni tasdiqlash</button><p><a id="account-link" href="/account" hidden>Kabinetga o‘tish</a></p><p><a href="/auth/sign-in">Yangi havola so‘rash</a></p>'
    : `<form>
        <label>Email <input name="email" type="email" autocomplete="email" required maxlength="254" disabled></label>
        <button disabled>Havola yuborish</button>
      </form>`;
  const headers = securityHeaders({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
  });
  return new Response(`<!doctype html>
    <html lang="uz"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} · LAYLE SHOP</title></head>
    <body><main><h1>${title}</h1>${form}<p role="status"></p>
    <noscript>Kirish uchun JavaScript kerak.</noscript></main>
    <script nonce="${nonce}">${verify ? verifyScript : signInScript + "\n  for (const input of form.elements) input.disabled = false;"}</script></body></html>`, { headers });
}
