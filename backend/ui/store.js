import { loadModeration } from './admin-catalog.js';
import { loadReservations } from './admin-reservations.js';
import { sellerCatalog } from './seller-catalog.js';

const $ = (id) => document.getElementById(id);
const api = '/api/v1';
const cartStorage = 'layle-shop-cart';

class ApiError extends Error {
  constructor(status, code) {
    super('Request failed');
    this.status = status;
    this.code = code;
  }
}

async function request(path, options) {
  const response = await fetch(api + path, options);
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new ApiError(response.status, failure?.error);
  }
  return response.status === 204 ? null : response.json();
}

function post(path, data, key) {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers['Idempotency-Key'] = key;
  return request(path, { method: 'POST', headers, body: JSON.stringify(data) });
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(text, run, secondary = false) {
  const button = element('button', text, secondary ? 'secondary' : '');
  button.type = 'button';
  button.addEventListener('click', run);
  return button;
}

function money(amount, currency, digits) {
  return new Intl.NumberFormat('uz-UZ', {
    style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(amount / 10 ** digits);
}

function notice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function readStorage(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current page still holds the cart and retry key.
  }
}

async function getUser() {
  try {
    return await request('/auth/me');
  } catch (error) {
    if (error.status === 401) return null;
    throw error;
  }
}

const statusLabels = {
  pending: 'Tasdiqlash kutilmoqda', confirmed: 'Tasdiqlangan', shipped: 'Jo‘natilgan',
  delivered: 'Yetkazilgan', cancelled: 'Bekor qilingan',
};

const orderActions = {
  buyer: {
    pending: { path: 'cancel', label: 'Buyurtmani bekor qilish', message: 'Buyurtma bekor qilindi.' },
    shipped: { path: 'receive', label: 'Qabul qilganimni tasdiqlash', message: 'Qabul qilganingiz tasdiqlandi.' },
  },
  seller: {
    pending: { path: 'confirm', label: 'Buyurtmani tasdiqlash', message: 'Buyurtma tasdiqlandi.' },
    confirmed: { path: 'ship', label: 'Jo‘natilgan deb belgilash', message: 'Buyurtma jo‘natilgan deb belgilandi.' },
  },
};

async function openShop(user) {
  const select = $('market');
  const catalog = $('catalog');
  const checkout = $('checkout');
  const message = $('checkout-status');
  const cart = new Map();
  const attemptStorage = user ? 'layle-checkout:' + user.id : '';
  let attempt = null;
  let submitting = false;
  let cursor = null;
  let catalogRequest;
  const { markets } = await request('/markets');
  const byCode = new Map(markets.map((market) => [market.code, market]));
  select.replaceChildren(...markets.map(({ name, code }) => new Option(name, code)));
  const savedCart = readStorage(cartStorage);
  if (byCode.has(savedCart?.country) && Array.isArray(savedCart.lines)) {
    select.value = savedCart.country;
    for (const line of savedCart.lines.slice(0, 10)) {
      if (typeof line?.variant?.variantId === 'string' && Number.isInteger(line.quantity) &&
          line.quantity > 0 && line.quantity <= 99) cart.set(line.variant.variantId, line);
    }
  }
  if (attemptStorage) {
    const saved = readStorage(attemptStorage);
    if (saved?.key && saved?.payload?.lines?.length) attempt = saved;
  }

  function keepAttempt(value) {
    attempt = value;
    if (attemptStorage) writeStorage(attemptStorage, value);
  }

  function renderCart() {
    const market = byCode.get(select.value);
    const rows = [];
    let total = 0;
    writeStorage(cartStorage, cart.size ? { country: select.value, lines: [...cart.values()] } : null);
    for (const line of cart.values()) {
      const { variant, quantity } = line;
      total += variant.unitPriceMinor * quantity;
      const row = element('div', undefined, 'cart-line');
      const controls = element('div', undefined, 'cart-controls');
      const amount = element('input');
      amount.type = 'number';
      amount.min = '1';
      amount.max = '99';
      amount.value = quantity;
      amount.disabled = Boolean(attempt);
      amount.setAttribute('aria-label', variant.name + ' miqdori');
      const index = rows.length;
      amount.addEventListener('change', () => {
        line.quantity = Math.min(99, Math.max(1, Math.trunc(Number(amount.value)) || 1));
        renderCart();
        $('cart').querySelectorAll('input')[index]?.focus();
      });
      const remove = action('Olib tashlash', () => {
        cart.delete(variant.variantId);
        renderCart();
      }, true);
      remove.disabled = Boolean(attempt);
      controls.append(amount, remove);
      row.append(element('strong', variant.name), element('p', variant.size + ' · ' + variant.color), controls);
      rows.push(row);
    }
    $('cart').replaceChildren(...(rows.length ? rows : [element('p', 'Savatcha bo‘sh.')]));
    $('cart-total').textContent = rows.length
      ? 'Mahsulotlar jami ' + money(total, market.currency, market.minorDigits) : '';
    checkout.hidden = !rows.length && !attempt;
    checkout.textContent = attempt ? 'Buyurtmani qayta tekshirish' : 'Buyurtma berish';
    checkout.disabled = submitting;
    select.disabled = !markets.length || Boolean(attempt);
  }

  function addToCart(variant) {
    if (attempt) {
      message.textContent = 'Avval oldingi buyurtmani qayta tekshiring.';
      return;
    }
    const first = cart.values().next().value;
    if (first && first.variant.sellerId !== variant.sellerId) {
      message.textContent = 'Bir buyurtmada bitta do‘kon mahsulotlarini tanlang.';
      return;
    }
    if (cart.has(variant.variantId)) {
      const line = cart.get(variant.variantId);
      line.quantity = Math.min(99, line.quantity + 1);
    } else if (cart.size < 10) {
      cart.set(variant.variantId, { variant, quantity: 1 });
    } else {
      message.textContent = 'Bir buyurtmaga ko‘pi bilan 10 ta variant qo‘shiladi.';
      return;
    }
    message.textContent = variant.name + ' savatchaga qo‘shildi.';
    renderCart();
  }

  function productCard(variant, market) {
    const card = element('article');
    if (variant.imageUrl || variant.image) {
      const image = element('img');
      image.src = variant.imageUrl || '/shop-assets/' + variant.image;
      image.alt = variant.name;
      image.loading = 'lazy';
      card.append(image);
    }
    card.append(
      element('h3', variant.name),
      element('p', variant.size + ' · ' + variant.color),
      element('p', money(variant.unitPriceMinor, market.currency, market.minorDigits)),
    );
    const add = action(variant.inStock ? 'Savatchaga qo‘shish' : 'Qolmagan', () => addToCart(variant));
    add.disabled = !variant.inStock;
    card.append(add);
    return card;
  }

  async function loadCatalog(append = false) {
    catalogRequest?.abort();
    const controller = new AbortController();
    catalogRequest = controller;
    const market = byCode.get(select.value);
    const params = new URLSearchParams({ country: market.code });
    if (append && cursor) params.set('after', cursor);
    $('more-products').disabled = true;
    if (!append) catalog.replaceChildren();
    try {
      const { variants, nextAfter } = await request('/catalog?' + params, { signal: controller.signal });
      if (controller.signal.aborted) return;
      catalog.append(...variants.map((variant) => productCard(variant, market)));
      if (!append && !variants.length) catalog.append(element('p', 'Bu bozor uchun mahsulotlar hali qo‘shilmagan.'));
      cursor = nextAfter;
      $('more-products').hidden = !cursor;
    } catch (error) {
      if (error.name !== 'AbortError') notice('Katalogni yuklashda xato yuz berdi. Sahifani yangilang.');
    } finally {
      if (catalogRequest === controller) $('more-products').disabled = false;
    }
  }

  select.addEventListener('change', () => {
    cart.clear();
    renderCart();
    message.textContent = 'Yetkazish davlati o‘zgardi. Mahsulotlarni qayta tanlang.';
    void loadCatalog();
  });
  $('more-products').addEventListener('click', () => void loadCatalog(true));
  checkout.addEventListener('click', async () => {
    if (submitting) return;
    if (!user?.roles.includes('buyer')) {
      message.replaceChildren(element('a', 'Buyurtma uchun hisobingizga kiring.'));
      message.firstChild.href = '/auth/sign-in';
      return;
    }
    if (!attempt) {
      const market = byCode.get(select.value);
      const selected = [...cart.values()];
      if (!market || !selected.length) return;
      keepAttempt({
        key: crypto.randomUUID(),
        payload: {
          country: market.code,
          currency: market.currency,
          sellerId: selected[0].variant.sellerId,
          lines: selected.map(({ variant, quantity }) => ({
            variantId: variant.variantId, unitPriceMinor: variant.unitPriceMinor, quantity,
          })),
        },
      });
    }
    submitting = true;
    message.textContent = 'Buyurtma tekshirilmoqda…';
    renderCart();
    try {
      const order = await post('/orders', attempt.payload, attempt.key);
      keepAttempt(null);
      cart.clear();
      const link = element('a', 'Buyurtmani kabinetda ko‘rish');
      link.href = '/account';
      message.replaceChildren(document.createTextNode(statusLabels[order.status] + '. '), link);
      if (markets.length) void loadCatalog();
    } catch (error) {
      if ([400, 403, 409].includes(error.status)) {
        keepAttempt(null);
        message.textContent = 'Buyurtma qabul qilinmadi. Narx va qoldiqni tekshirib, mahsulotlarni qayta tanlang.';
        if (markets.length) void loadCatalog();
      } else if (error.status === 401) {
        const link = element('a', 'Hisobga qayta kiring.');
        link.href = '/auth/sign-in';
        message.replaceChildren(link);
      } else {
        message.textContent = 'Javob kelmadi. Shu buyurtmani qayta tekshiring.';
      }
    } finally {
      submitting = false;
      renderCart();
    }
  });
  renderCart();
  if (!markets.length) notice('Hozir yetkazish bozorlaridan hech biri faol emas.');
  else await loadCatalog();
}

function orderCard(summary, view) {
  const card = element('article');
  const state = element('p');
  const deadline = element('p');
  const tracking = element('p');
  const detail = element('div', undefined, 'order-detail');
  const controls = element('div');
  const path = '/orders/' + encodeURIComponent(summary.id);
  detail.hidden = true;

  function showStatus(order) {
    const { status, pendingExpiresAt, cancellationReason } = order;
    const pendingDeadline = status === 'pending' && pendingExpiresAt;
    const expired = Boolean(pendingDeadline && pendingExpiresAt * 1000 <= Date.now());
    state.textContent = cancellationReason === 'expired' ? 'Muddati tugab bekor qilingan' :
      expired ? 'Muddati tugagan' : (statusLabels[status] ?? status);
    deadline.hidden = !pendingDeadline;
    if (pendingDeadline) {
      const date = new Intl.DateTimeFormat('uz-UZ', { dateStyle: 'short', timeStyle: 'short' });
      deadline.textContent = 'Band qilish muddati ' + date.format(pendingExpiresAt * 1000);
    }
    tracking.hidden = !order.trackingNumber;
    if (order.trackingNumber) tracking.textContent = order.shipmentCarrier + ' · Kuzatuv raqami ' + order.trackingNumber;
    return expired;
  }

  function renderState(order) {
    const expired = showStatus(order);
    controls.replaceChildren();
    const change = orderActions[view][order.status];
    if (!change || (expired && view === 'seller')) return;
    const trackingFields = element('fieldset', undefined, 'catalog-fields');
    const inputs = {};
    if (change.path === 'ship') {
      for (const [name, title, max] of [['shipmentCarrier', 'Kargo kompaniyasi', 80], ['trackingNumber', 'Kuzatuv raqami', 64]]) {
        const label = element('label', title);
        const input = element('input');
        input.maxLength = max;
        label.append(input);
        trackingFields.append(label);
        inputs[name] = input;
      }
    }
    const button = action(change.label, async () => {
      button.disabled = true;
      expand.disabled = true;
      trackingFields.disabled = true;
      try {
        const payload = Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, input.value]));
        const result = await post(path + '/' + change.path, payload);
        renderState(result);
        notice(change.message);
      } catch (error) {
        if (error.code === 'invalid_tracking') {
          notice('Kargo kompaniyasi va kuzatuv raqamini birga kiriting. Raqamda lotin harflari, raqamlar, tire va pastki chiziq ishlatiladi.');
          return;
        }
        if (error.status === 409) {
          const current = await request(path).catch(() => null);
          if (current) {
            renderState(current);
            notice('Buyurtma holati o‘zgargan. Joriy holat ko‘rsatildi.');
            return;
          }
        }
        notice('Buyurtma holatini yangilab bo‘lmadi. Qayta urinib ko‘ring.');
      } finally {
        button.disabled = false;
        expand.disabled = false;
        trackingFields.disabled = false;
      }
    }, view === 'buyer');
    if (trackingFields.children.length) {
      trackingFields.append(button);
      controls.append(trackingFields);
    } else controls.append(button);
  }

  const expand = action('Tafsilotlar', async () => {
    if (!detail.hidden) {
      detail.hidden = true;
      expand.textContent = 'Tafsilotlar';
      expand.setAttribute('aria-expanded', 'false');
      return;
    }
    expand.disabled = true;
    try {
      const order = await request(path);
      detail.hidden = false;
      expand.textContent = 'Yopish';
      expand.setAttribute('aria-expanded', 'true');
      const lines = element('ul');
      for (const line of order.lines) {
        lines.append(element('li', line.name + ' · ' + line.size + ' · ' + line.color + ' × ' + line.quantity));
      }
      const total = element('p', 'Mahsulotlar jami ' + money(order.subtotalMinor, order.currency, order.minorDigits));
      detail.replaceChildren(lines, total, tracking, controls);
      renderState(order);
    } catch {
      notice('Buyurtma tafsilotlarini olishda xato yuz berdi.');
    } finally {
      expand.disabled = false;
    }
  }, true);
  expand.setAttribute('aria-expanded', 'false');
  showStatus(summary);
  card.append(element('h3', '#' + summary.id.slice(0, 8)), state, deadline, expand, detail);
  return card;
}

function orderList(view) {
  const list = $(view + '-list');
  const more = $('more-' + view + '-orders');
  let before;
  let controller;
  async function load({ sellerId, append = false } = {}) {
    controller?.abort();
    controller = new AbortController();
    const active = controller;
    const params = new URLSearchParams();
    if (sellerId) params.set('sellerId', sellerId);
    if (append && before) params.set('before', before);
    if (!append) list.replaceChildren();
    more.disabled = true;
    try {
      const orders = await request('/orders?' + params, { signal: active.signal });
      if (active.signal.aborted) return;
      list.append(...orders.orders.map((order) => orderCard(order, view)));
      if (!append && !orders.orders.length) list.append(element('p', 'Buyurtmalar hali yo‘q.'));
      before = orders.nextBefore;
      more.hidden = !before;
    } catch (error) {
      if (error.name !== 'AbortError') notice('Buyurtmalarni olishda xato yuz berdi.');
    } finally {
      if (controller === active) more.disabled = false;
    }
  }
  return { load, more };
}

async function openAccount(user) {
  if (!user) {
    const link = element('a', 'Email orqali kirish');
    link.href = '/auth/sign-in';
    $('identity').append(link);
    return;
  }
  $('identity').textContent = user.email;
  const logout = $('logout');
  logout.hidden = false;
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      await post('/auth/logout', {});
      location.assign('/account');
    } catch {
      notice('Chiqishda xato yuz berdi.');
      logout.disabled = false;
    }
  });

  const pending = [];
  if (user.roles.includes('buyer')) {
    $('buyer-orders').hidden = false;
    const buyer = orderList('buyer');
    buyer.more.addEventListener('click', () => void buyer.load({ append: true }));
    pending.push(buyer.load());
  }
  if (user.roles.includes('seller')) {
    pending.push((async () => {
      const { sellers } = await request('/sellers/mine');
      $('seller-tools').hidden = false;
      const select = $('seller');
      const seller = orderList('seller');
      const products = sellerCatalog({ request, post, element, action });
      select.replaceChildren(...sellers.map(({ name, id }) => new Option(name, id)));
      select.disabled = !sellers.length;
      if (!sellers.length) {
        $('seller-products').append(element('p', 'Faol do‘kon yo‘q.'));
        $('seller-orders').hidden = true;
        return;
      }
      const load = (sellerId) => Promise.all([products.load(sellerId), seller.load({ sellerId })]);
      select.addEventListener('change', () => void load(select.value));
      seller.more.addEventListener('click', () => void seller.load({ sellerId: select.value, append: true }));
      await load(select.value);
    })());
  }
  if (user.roles.includes('admin')) {
    $('admin-catalog').hidden = false;
    $('admin-reservations').hidden = false;
    pending.push(loadModeration({ request, post, element, action }), loadReservations({ request, post, element }));
  }
  await Promise.all(pending);
}

try {
  const user = await getUser();
  $('sign-in').hidden = Boolean(user);
  if (document.body.dataset.page === 'shop') await openShop(user);
  else await openAccount(user);
} catch {
  notice('Sahifani yuklashda xato yuz berdi. Qayta urinib ko‘ring.');
}
