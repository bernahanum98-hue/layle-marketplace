import { securityHeaders } from './http.mjs';

const shop = `
  <section class="intro">
    <h1>Do‘kon</h1>
    <label for="market">Yetkazish davlati</label>
    <select id="market" disabled></select>
  </section>
  <div class="store-grid">
    <section aria-label="Katalog">
      <div id="catalog" class="catalog"></div>
      <button id="more-products" class="secondary" hidden>Ko‘proq mahsulot</button>
    </section>
    <aside aria-labelledby="cart-title">
      <h2 id="cart-title">Savatcha</h2>
      <div id="cart"></div>
      <p id="cart-total"></p>
      <button id="checkout" hidden>Buyurtma berish</button>
      <p id="checkout-status" role="status"></p>
    </aside>
  </div>`;

const account = `
  <section class="intro">
    <h1>Kabinet</h1>
    <p id="identity"></p>
    <button class="secondary" id="logout" hidden>Chiqish</button>
  </section>
  <section id="buyer-orders" hidden>
    <h2>Buyurtmalarim</h2>
    <div id="buyer-list" class="orders"></div>
    <button id="more-buyer-orders" class="secondary" hidden>Ko‘proq buyurtma</button>
  </section>
  <section id="seller-tools" hidden>
    <h2>Sotuvchi kabineti</h2>
    <label for="seller">Do‘kon</label>
    <select id="seller"></select>
    <section id="seller-catalog">
      <h3>Mahsulotlar</h3>
      <div id="seller-products"></div>
    </section>
    <section id="seller-orders">
      <h3>Sotuvchi buyurtmalari</h3>
      <div id="seller-list" class="orders"></div>
      <button id="more-seller-orders" class="secondary" hidden>Ko‘proq buyurtma</button>
    </section>
  </section>
  <section id="admin-catalog" hidden>
    <h2>Mahsulot moderatsiyasi</h2>
    <div id="moderation-queue"></div>
  </section>
  <section id="admin-reservations" hidden>
    <h2>Buyurtma band qilish muddati</h2>
    <div id="reservation-settings"></div>
  </section>`;

export function storePage(page) {
  const isShop = page === 'shop';
  const nav = (href, label, selected) =>
    `<a href="${href}"${selected ? ' aria-current="page"' : ''}>${label}</a>`;
  return new Response(`<!doctype html>
<html lang="uz"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${isShop ? 'Do‘kon' : 'Kabinet'} · LAYLE SHOP</title>
<link rel="icon" href="/shop-assets/layleshop-logo.webp">
<link rel="stylesheet" href="/shop-assets/store.css">
<script type="module" src="/shop-assets/store.js"></script></head>
<body data-page="${page}"><header><div class="wrap bar">
<a class="brand" href="/shop"><img alt="" width="44" height="44" src="/shop-assets/layleshop-logo.webp">LAYLE SHOP</a>
<nav aria-label="Asosiy bo‘limlar">
${nav('/shop', 'Do‘kon', isShop)}
${nav('/account', 'Kabinet', !isShop)}
<a id="sign-in" href="/auth/sign-in">Kirish</a>
</nav></div></header>
<main class="wrap"><p id="notice" role="status" hidden></p>
${isShop ? shop : account}
<noscript>Do‘kon va kabinet uchun JavaScript kerak.</noscript>
</main></body></html>`, {
    headers: securityHeaders({
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    }),
  });
}
