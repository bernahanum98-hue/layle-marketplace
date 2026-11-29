const $ = id => document.getElementById(id);
const statusLabels = {
  pending: 'Tasdiqlash kutilmoqda', confirmed: 'Tasdiqlandi', preparing: 'Tayyorlanmoqda',
  shipped: 'Jo‘natildi', delivered: 'Yetkazildi', cancelled: 'Bekor qilindi',
};
const errors = {
  insufficient_stock: 'Omborda kerakli miqdor yo‘q.',
  stale_order: 'Buyurtma yangilangan. Sahifani yangilab qayta tekshiring.',
  stale_stock: 'Qoldiq yangilangan. Sahifani yangilab qayta tekshiring.',
  shipping_required: 'Yetkazish haqini kiriting. Bepul bo‘lsa 0 yozing.',
  invalid_payment: 'To‘lovni buyurtma tasdiqlangach belgilang. To‘langan buyurtmani bekor qilishdan oldin to‘lovni qaytarishni hal qiling.',
  shipping_details_required: 'Jo‘natishdan avval to‘lovni belgilang va kuzatuv raqamini kiriting.',
  invalid_order_id: 'Buyurtma raqamini to‘liq kiriting. U LY- bilan boshlanadi.',
};
const format = value => '$' + (value / 100).toFixed(2);
let next;
let search = new URLSearchParams();
let loadVersion = 0;
function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function input(name, type, value, attrs = {}) {
  const control = element('input');
  control.name = name;
  control.type = type;
  control.value = value;
  Object.assign(control, attrs);
  return control;
}
function label(title, control) {
  const node = element('label');
  if (control.type === 'checkbox') node.className = 'check';
  node.append(element('span', title), control);
  return node;
}
async function api(path, payload) {
  const response = await fetch('./api/' + path, {
    cache: 'no-store', credentials: 'same-origin',
    ...(payload && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(errors[result.error] || 'Amal bajarilmadi. Qayta urinib ko‘ring.');
  }
  return response.json();
}
function submit(form, action) {
  const button = element('button', 'Saqlash');
  form.append(button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    try {
      await action(new FormData(form));
      await load();
      $('feedback').textContent = 'Saqlandi.';
    } catch (error) {
      $('feedback').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}
function stockForm(product) {
  const form = element('form');
  form.className = 'stock';
  form.append(
    label(product.name + ' · ' + product.size + ' · ' + product.sku,
      input('stock', 'number', product.stock, { required: true, min: 0, max: 1000000, step: 1 })),
  );
  submit(form, data => api('stock/' + product.sku, { stock: Number(data.get('stock')), previous: product.stock }));
  return form;
}
function orderCard(order) {
  const card = element('article');
  card.append(
    element('h3', order.id + ' · ' + statusLabels[order.status]),
    element('p', order.created_at + ' UTC · ' + order.name + ' · ' + order.phone),
    element('p', order.address),
  );
  const lines = element('ul');
  for (const line of order.lines) lines.append(element('li', line.name + ' · ' + line.size + ' × ' + line.quantity));
  card.append(lines, element('p', 'Mahsulotlar ' + format(order.subtotal) +
    (order.total === null ? ' · Yetkazish tasdiqlanmagan' : ' · Jami ' + format(order.total)) +
    (order.paid ? ' · To‘landi' : ' · To‘lov kutilmoqda')));
  if (order.tracking) card.append(element('p', 'Kuzatuv raqami ' + order.tracking));
  if (['delivered', 'cancelled'].includes(order.status)) return card;
  const form = element('form');
  const status = element('select');
  status.name = 'status';
  order.options.forEach(value => status.add(new Option(statusLabels[value], value, false, value === order.status)));
  form.append(label('Holat', status),
    label('Yetkazish haqi ($)', input('shipping', 'number', order.shipping === null ? '' : order.shipping / 100,
      { min: 0, max: 10000, step: 0.01 })),
    label('To‘lov tasdiqlandi', input('paid', 'checkbox', 'yes', { checked: order.paid })),
    label('Kuzatuv raqami', input('tracking', 'text', order.tracking, { maxLength: 100 })),
  );
  submit(form, data => api('orders/' + order.id, {
    version: order.version, status: data.get('status'), paid: data.has('paid'),
    shipping: data.get('shipping') === '' ? null : Math.round(Number(data.get('shipping')) * 100),
    tracking: data.get('tracking'),
  }));
  card.append(form);
  return card;
}
async function load(before) {
  const version = ++loadVersion;
  const query = new URLSearchParams(search);
  if (before) query.set('before', before);
  const { orders, variants, counts, next: remaining } = await api('orders?' + query);
  if (version !== loadVersion) return;
  next = remaining;
  $('more').hidden = !next;
  if (before) {
    $('orders').append(...orders.map(orderCard));
    return;
  }
  $('stock').replaceChildren(...variants.map(stockForm));
  const summary = Object.entries(statusLabels).map(([status, label]) => element('li', label + ' · ' + (counts?.[status] || 0)));
  $('order-summary').replaceChildren(...summary);
  const empty = search.size ? 'Mos buyurtma topilmadi.' : 'Buyurtmalar hozircha yo‘q.';
  $('orders').replaceChildren(...(orders.length ? orders.map(orderCard) : [element('p', empty)]));
}
function refresh() {
  $('feedback').textContent = '';
  return load().catch(error => { $('feedback').textContent = error.message; });
}
for (const [value, label] of Object.entries(statusLabels)) $('filter-status').add(new Option(label, value));
$('order-filters').onsubmit = event => {
  event.preventDefault();
  search = new URLSearchParams();
  if ($('filter-status').value) search.set('status', $('filter-status').value);
  if ($('filter-order').value.trim()) search.set('order', $('filter-order').value.trim());
  refresh();
};
$('order-filters').onreset = () => {
  search = new URLSearchParams();
  refresh();
};
$('refresh').onclick = refresh;
$('more').onclick = async () => {
  $('more').disabled = true;
  try { await load(next); } catch (error) { $('feedback').textContent = error.message; }
  finally { $('more').disabled = false; }
};
refresh();
