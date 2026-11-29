(() => {
  const field = document.querySelector('#commerce-form');
  const output = document.querySelector('#commerce-result');
  const trackDialog = document.querySelector('#commerce-tracking');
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
    sales_unavailable: 'Buyurtma xizmati vaqtincha ishlamayapti. WhatsApp yoki Telegram orqali bog‘laning.',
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
  function showReceipt(id, key) {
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
    const trackingStatus = trackDialog.querySelector('[role=status]');
    trackingStatus.textContent = 'Yuklanmoqda…';
    if (!trackDialog.open) trackDialog.showModal();
    try {
      const result = await api('track', { id: match[1], key: match[2] });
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
  trackDialog.querySelector('button').onclick = () => trackDialog.close();
  trackDialog.addEventListener('close', () => {
    if (location.hash.startsWith('#buyurtma=')) history.replaceState(null, '', location.pathname + location.search);
  });
  async function activate() {
    try {
      if (!(await api('shop')).active) return;
    } catch { return; }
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
