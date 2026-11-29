(() => {
  const field = document.querySelector('#commerce-form');
  const output = document.querySelector('#commerce-result');
  const trackDialog = document.querySelector('#commerce-tracking');
  const orderHistory = document.querySelector('#order-history-list');
  const historyKey = 'layle-order-history';
  let receipts = [];
  try {
    const stored = JSON.parse(localStorage.getItem(historyKey));
    if (Array.isArray(stored)) {
      receipts = stored.filter(item => /^LY-[0-9A-F]{16}$/.test(item?.id) &&
        /^[A-Za-z0-9_-]{43}$/.test(item.key) && Number.isFinite(new Date(item.date).getTime())).slice(0, 30);
    }
  } catch {}
  const statusLabels = {
    pending: 'Tasdiqlash kutilmoqda', confirmed: 'Tasdiqlandi', preparing: 'Tayyorlanmoqda',
    shipped: 'Jo‘natildi', delivered: 'Yetkazildi', cancelled: 'Bekor qilindi',
  };
  const format = value => '$' + (value / 100).toFixed(2);
  const orderErrors = {
    empty_cart: 'Avval aksiyadagi mahsulotni savatga qo‘shing.',
    invalid_fields: 'Ism, telefon va manzilni tekshirib, yana urinib ko‘ring.',
    invalid_product: 'Savatchadagi mahsulotlardan biri yangilangan. Savatni tekshiring.',
    rate_limit: 'So‘rovlar ko‘payib ketdi. Bir daqiqadan keyin yana urinib ko‘ring.',
    sales_unavailable: 'Buyurtma xizmati vaqtincha ishlamayapti. Birozdan keyin qayta urinib ko‘ring.',
  };
  async function api(path, payload) {
    const response = await fetch('./api/' + path, {
      credentials: 'same-origin', cache: 'no-store',
      ...(payload && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw new Error(failure.error || 'request_failed');
    }
    return response.json();
  }
  function randomKey() {
    return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
      .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  }
  async function orderKey(payload) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
    const signature = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    let key = randomKey();
    try {
      const prior = JSON.parse(sessionStorage.getItem('layle-order-draft'));
      if (prior?.signature === signature) key = prior.key;
      else sessionStorage.setItem('layle-order-draft', JSON.stringify({ signature, key }));
    } catch {}
    return key;
  }
  function trackingLink(id, key) {
    const url = new URL(location.href);
    url.hash = 'buyurtma=' + id + '.' + key;
    return url.href;
  }
  function renderOrderHistory() {
    const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
    if (!receipts.length) {
      orderHistory.textContent = t('noOrders');
      return;
    }
    orderHistory.replaceChildren(...receipts.map(({ id, key, date }) => {
      const row = document.createElement('div');
      row.className = 'layle-order-row';
      const label = document.createElement('span');
      label.textContent = id + ' · ' + dates.format(new Date(date));
      const link = document.createElement('a');
      link.href = trackingLink(id, key);
      link.textContent = marketText('track');
      link.onclick = event => {
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && link.hash === location.hash) {
          event.preventDefault();
          showTracking();
        }
      };
      row.append(label, link);
      return row;
    }));
  }
  function saveReceipt(id, key, date = new Date().toISOString()) {
    if (receipts.some(item => item.id === id && item.key === key)) return;
    receipts = [{ id, key, date }, ...receipts].slice(0, 30);
    try { localStorage.setItem(historyKey, JSON.stringify(receipts)); } catch {}
    renderOrderHistory();
  }
  function showReceipt(id, key) {
    saveReceipt(id, key);
    const link = document.createElement('a');
    link.href = trackingLink(id, key);
    link.textContent = id + ' · Buyurtmani kuzatish';
    output.replaceChildren('So‘rov qabul qilindi. ', link);
    if (!navigator.clipboard?.writeText) return;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'alt';
    copy.textContent = 'Havolani nusxalash';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        copy.textContent = 'Havola nusxalandi';
      } catch {
        link.focus();
        copy.textContent = 'Havolani bosib turing va nusxalang';
      }
    };
    output.append(' ', copy);
  }
  async function showTracking() {
    const match = location.hash.match(/^#buyurtma=(LY-[0-9A-F]{16})\.([A-Za-z0-9_-]{43})$/);
    if (!match) return;
    const requestedHash = location.hash;
    const trackingStatus = trackDialog.querySelector('[role=status]');
    trackingStatus.textContent = 'Yuklanmoqda…';
    if (!trackDialog.open) trackDialog.showModal();
    try {
      const result = await api('track', { id: match[1], key: match[2] });
      if (location.hash !== requestedHash || !trackDialog.open) return;
      const orderDate = new Date(result.created_at);
      saveReceipt(match[1], match[2], Number.isFinite(orderDate.getTime()) ? orderDate.toISOString() : undefined);
      const summary = [
        result.id + ' · ' + statusLabels[result.status],
        ...result.lines.map(line => line.name + ' · ' + line.size + ' × ' + line.quantity),
        'Mahsulotlar ' + format(result.subtotal),
        result.total === null ? 'Yetkazish haqi tasdiqlanmoqda.' : 'Yetkazish ' + format(result.shipping) + ' · Jami ' + format(result.total),
        result.paid ? 'To‘lov tasdiqlandi.' : 'To‘lov kutilmoqda.',
        ...(result.tracking ? ['Kuzatuv raqami ' + result.tracking] : []),
      ];
      trackingStatus.replaceChildren(...summary.map(text => {
        const line = document.createElement('p');
        line.textContent = text;
        return line;
      }));
    } catch {
      if (location.hash !== requestedHash || !trackDialog.open) return;
      trackingStatus.textContent = 'Buyurtma topilmadi yoki aloqa uzildi. Havolani tekshirib, yangilang.';
    }
  }
  field.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = field.querySelector('button');
    if (submit.disabled) return;
    submit.disabled = true;
    const values = new FormData(field);
    const lines = Object.entries(marketQuantities).sort(([a], [b]) => a.localeCompare(b))
      .map(([sku, quantity]) => ({ sku, quantity }));
    const payload = {
      name: values.get('name').trim(), phone: values.get('phone').trim(),
      address: values.get('address').trim(), lines,
    };
    output.replaceChildren();
    try {
      if (!lines.length) throw new Error('empty_cart');
      const key = await orderKey(payload);
      const { id } = await api('orders', { ...payload, requestId: key });
      showReceipt(id, key);
      try { sessionStorage.removeItem('layle-order-draft'); } catch {}
      for (const { sku, quantity } of lines) {
        const remaining = (marketQuantities[sku] || 0) - quantity;
        if (remaining > 0) marketQuantities[sku] = remaining;
        else delete marketQuantities[sku];
      }
      try { localStorage.setItem(marketBasketKey, JSON.stringify(marketQuantities)); } catch {}
      field.reset();
      render();
    } catch (error) {
      output.textContent = orderErrors[error.message] ||
        'So‘rov natijasi tasdiqlanmadi. Xuddi shu ma’lumotlar bilan qayta urinib ko‘ring.';
    } finally {
      submit.disabled = false;
    }
  });
  function closeTracking() {
    if (location.hash.startsWith('#buyurtma=')) history.replaceState(null, '', location.pathname + location.search);
    trackDialog.close();
  }
  trackDialog.querySelector('button').onclick = closeTracking;
  trackDialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeTracking();
  });
  async function activate() {
    let shop;
    try {
      shop = await api('shop');
      if (!shop.active) return;
    } catch { return; }
    field.dataset.active = 'true';
    document.querySelector('#market-demo-tabs').classList.add('hidden');
    document.querySelector('#market-seller-link').classList.remove('hidden');
    document.querySelector('#order-history').hidden = false;
    renderOrderHistory();
    syncMarketAvailability(shop.availability);
    document.addEventListener('layle-language', () => {
      renderOrderHistory();
      syncMarketAvailability();
    });
    window.addEventListener('focus', async () => {
      try { syncMarketAvailability((await api('shop')).availability); } catch {}
    });
    const basket = document.querySelector('#market-basket');
    const sync = () => {
      field.hidden = basket.classList.contains('hidden');
    };
    new MutationObserver(sync).observe(basket, { attributes: true, attributeFilter: ['class'] });
    sync();
    window.addEventListener('hashchange', showTracking);
    showTracking();
  }
  activate();
})();
