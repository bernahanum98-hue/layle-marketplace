import { randomToken } from './auth.mjs';
import { securityHeaders } from './http.mjs';

const signInScript = `
  const codeForm = document.querySelector('#code-form');

  function enableForm(form, path, onResponse) {
    const status = form.querySelector('[role="status"]');
    const button = form.querySelector('button');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(form));
      button.disabled = true;
      status.textContent = '';
      try {
        const result = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fields),
        });
        if (result.status === 429) {
          status.textContent = 'So‘rovlar juda ko‘p. Birozdan keyin qayta urinib ko‘ring.';
        } else {
          status.textContent = onResponse(result.status, fields) ?? 'Kirish xizmati hozir mavjud emas.';
        }
      } catch {
        status.textContent = 'Tarmoq bilan aloqa uzildi. Qayta urinib ko‘ring.';
      } finally {
        button.disabled = false;
      }
    });
    for (const input of form.elements) input.disabled = false;
  }

  enableForm(document.querySelector('#request-form'), '/api/v1/auth/email/request', (status, fields) => {
    if (status === 202) {
      codeForm.elements.email.value = fields.email;
      return 'Emailingizni tekshiring va yangi xatdagi 8 xonali kodni quyida kiriting.';
    }
    if (status === 400) return 'Email manzilini tekshiring.';
  });

  enableForm(codeForm, '/api/v1/auth/email/verify-code', (status) => {
    if (status === 204) {
      location.assign('/account');
      return 'Hisobingizga kirdingiz.';
    }
    if (status === 400) return 'Kodni va email manzilini tekshiring. Kod muddati tugagan bo‘lsa, yangi kod so‘rang.';
  });
`;

const verifyScript = `
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  const button = document.querySelector('button');
  const status = document.querySelector('[role="status"]');
  if (/^[a-f0-9]{64}$/.test(token)) button.disabled = false;
  else status.textContent = 'Havola yaroqsiz. Emaildagi kod bilan kiring.';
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
      else if (result.status === 400) status.textContent = 'Havola yaroqsiz yoki boshqa brauzer uchun. Emaildagi kod bilan kiring.';
      else status.textContent = 'Kirish amalga oshmadi. Emaildagi kod bilan kirib ko‘ring.';
    } catch {
      status.textContent = 'Tarmoq bilan aloqa uzildi. Emaildagi kod bilan kirib ko‘ring.';
    }
  });
`;

export function authPage(verify) {
  const nonce = randomToken();
  const title = verify ? 'Email orqali kirishni tasdiqlash' : 'Email orqali kirish';
  const content = verify
    ? `<button type="button" disabled>Kirishni tasdiqlash</button>
      <p role="status"></p>
      <p><a id="account-link" href="/account" hidden>Kabinetga o‘tish</a></p>
      <p><a href="/auth/sign-in#code">Emaildagi kod bilan kirish</a></p>
      <p><a href="/auth/sign-in">Yangi kod yoki havola so‘rash</a></p>`
    : `<form id="request-form">
        <label>Email <input name="email" type="email" autocomplete="email" required maxlength="254" disabled></label>
        <button disabled>Kod va havola yuborish</button>
        <p role="status"></p>
      </form>
      <section id="code" aria-labelledby="code-title">
        <h2 id="code-title">Emaildagi kod bilan kirish</h2>
        <p>Xatdagi 8 xonali kodni kiriting. Kod 15 daqiqa amal qiladi.</p>
        <form id="code-form">
          <p><label>Hisob manzili <input name="email" type="email" autocomplete="email" required maxlength="254" disabled></label></p>
          <p><label>Kirish kodi <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" minlength="8" maxlength="8" required disabled></label></p>
          <button disabled>Kod bilan kirish</button>
          <p role="status"></p>
        </form>
      </section>`;
  const headers = securityHeaders({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
  });
  return new Response(`<!doctype html>
    <html lang="uz"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} · LAYLE SHOP</title></head>
    <body><main><h1>${title}</h1>${content}
    <noscript>Kirish uchun JavaScript kerak.</noscript></main>
    <script nonce="${nonce}">${verify ? verifyScript : signInScript}</script></body></html>`, { headers });
}
