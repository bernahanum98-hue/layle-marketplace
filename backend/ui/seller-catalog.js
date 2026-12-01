const productStatuses = { draft: 'Qoralama', active: 'Sotuvda', archived: 'Arxivda' };
const writeErrors = {
  variant_conflict: 'Bu SKU yoki razmer va rang birikmasi do‘konda mavjud.',
  product_needs_price: 'Sotuvga chiqarishdan oldin kamida bitta variantga narx kiriting.',
  stock_changed: 'Qoldiq o‘zgargan. Mahsulotni yopib, qayta oching.',
  price_changed: 'Narx o‘zgargan. Mahsulotni yopib, qayta oching.',
  catalog_changed: 'Mahsulot o‘zgargan. Uni yopib, qayta oching.',
  product_review_locked: 'Tahrirlash uchun mahsulotni qoralamaga qaytaring.',
  invalid_product_image: 'Haqiqiy PNG yoki JPEG rasmini tanlang.',
  body_too_large: 'Rasm hajmi 2 MiB dan oshmasligi kerak.',
  images_unavailable: 'Rasm yuklash xizmati hozir sozlanmagan.',
};

function decimalPrice(amount, digits) {
  if (amount === undefined) return '';
  const divisor = 10 ** digits;
  const whole = String(Math.floor(amount / divisor));
  return digits ? whole + '.' + String(amount % divisor).padStart(digits, '0') : whole;
}

function minorPrice(value, digits) {
  const match = value.trim().match(/^([0-9]+)(?:[.,]([0-9]+))?$/);
  if (!match || (match[2]?.length ?? 0) > digits) return null;
  const amount = Number(match[1] + (match[2] ?? '').padEnd(digits, '0'));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function sellerCatalog({ request, post, element, action }) {
  const panel = document.getElementById('seller-products');
  let controller;

  function editor(label, save) {
    const form = element('form');
    const fields = element('fieldset', undefined, 'catalog-fields');
    const submit = element('button', label);
    submit.type = 'submit';
    const status = element('p', '', 'catalog-status');
    status.setAttribute('role', 'status');
    form.append(fields, status);
    fields.append(submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      fields.disabled = true;
      status.textContent = '';
      try {
        status.textContent = await save(values, form);
      } catch (error) {
        status.textContent = writeErrors[error.code] ?? 'Saqlab bo‘lmadi. Qayta urinib ko‘ring.';
      } finally {
        fields.disabled = false;
      }
    });
    const addField = (name, title, control) => {
      const wrapper = element('label', title);
      control.name = name;
      control.required = true;
      wrapper.append(control);
      fields.insertBefore(wrapper, submit);
      return control;
    };
    return { form, addField };
  }

  function input(maxLength, value = '') {
    const field = element('input');
    field.value = value;
    field.maxLength = maxLength;
    return field;
  }

  function select(options, current) {
    const field = element('select');
    field.append(...options.map(([value, label]) => new Option(label, value)));
    if (current) field.value = current;
    return field;
  }

  function variantCard(variant, shop, currencies) {
    const card = element('article', undefined, 'catalog-editors');
    const path = shop + '/variants/' + encodeURIComponent(variant.id);
    card.append(element('h4', variant.sku + ' · ' + variant.size + ' · ' + variant.color));
    const stock = input(10, String(variant.stock));
    stock.type = 'number';
    stock.min = '0';
    stock.max = '1000000000';
    stock.step = '1';
    const inventory = editor('Qoldiqni saqlash', async (values) => {
      const saved = await post(path + '/stock', { stock: Number(values.stock), expectedVersion: variant.stockVersion });
      variant.stockVersion = saved.stockVersion;
      stock.value = String(saved.stock);
      return 'Qoldiq saqlandi.';
    });
    inventory.addField('stock', 'Sotuvga mavjud qoldiq', stock);
    card.append(inventory.form);

    if (!currencies.length) {
      card.append(element('p', 'Do‘kon uchun valyutalar hali sozlanmagan.'));
      return card;
    }

    const amounts = new Map(variant.prices.map(({ currency, amountMinor }) => [currency, amountMinor]));
    const precision = new Map(currencies.map(({ code, minorDigits }) => [code, minorDigits]));
    const currency = select(currencies.map(({ code }) => [code, code]));
    const price = input(24);
    price.inputMode = 'decimal';
    const showPrice = () => {
      price.value = decimalPrice(amounts.get(currency.value), precision.get(currency.value));
    };
    const pricing = editor('Narxni saqlash', async ({ currency: code, price: value }) => {
      const amountMinor = minorPrice(value, precision.get(code));
      if (amountMinor === null) return 'Narxni valyuta aniqligiga mos kiriting.';
      const saved = await post(path + '/price', {
        currency: code, amountMinor, expectedAmountMinor: amounts.get(code) ?? null,
      });
      amounts.set(code, saved.amountMinor);
      showPrice();
      return 'Narx saqlandi.';
    });
    pricing.addField('currency', 'Narx valyutasi', currency);
    pricing.addField('price', 'Narx', price);
    currency.addEventListener('change', showPrice);
    showPrice();
    card.append(pricing.form);
    return card;
  }

  function productCard(product, shop, currencies, signal) {
    const details = element('details', undefined, 'catalog-product');
    const heading = element('summary');
    const content = element('div', undefined, 'catalog-editors');
    const path = shop + '/products/' + encodeURIComponent(product.id);
    const showHeading = () => {
      const review = { pending: 'Ko‘rib chiqilmoqda', rejected: 'Rad etilgan' };
      heading.textContent = product.name + ' · ' + (review[product.moderationState] ?? productStatuses[product.status]);
    };
    let loadNumber = 0;
    showHeading();
    details.append(heading, content);

    details.addEventListener('toggle', async () => {
      const currentLoad = ++loadNumber;
      if (!details.open) return;
      content.replaceChildren(element('p', 'Mahsulot yuklanmoqda…'));
      try {
        const data = await request(path, { signal });
        if (currentLoad !== loadNumber || signal.aborted) return;
        product = data.product;
        showHeading();

        const edit = editor('Mahsulotni saqlash', async ({ name, status }) => {
          product = await post(path, {
            name, status, expectedName: product.name, expectedStatus: product.status,
            expectedModerationVersion: product.moderationVersion,
          });
          renderReview();
          return product.moderationState === 'pending' ? 'Mahsulot ko‘rib chiqishga yuborildi.' : 'Mahsulot saqlandi.';
        });
        const nameField = edit.addField('name', 'Mahsulot nomi', input(120, product.name));
        const statusField = edit.addField('status', 'Mahsulot holati', select([]));
        const reason = element('p');
        const preview = element('img', undefined, 'catalog-photo');
        const upload = editor('Rasmni yuklash', async ({ photo }, form) => {
          await request(path + '/image', {
            method: 'POST', headers: { 'Content-Type': photo.type }, body: photo,
          });
          product.hasPhoto = true;
          preview.src = '/api/v1' + path + '/image?v=' + crypto.randomUUID();
          preview.hidden = false;
          form.reset();
          return 'Rasm saqlandi.';
        });
        const file = element('input');
        file.type = 'file';
        file.accept = 'image/jpeg,image/png';
        upload.addField('photo', 'Mahsulot rasmi', file);
        if (product.hasPhoto) preview.src = '/api/v1' + path + '/image';
        const variants = element('div', undefined, 'catalog-editors');
        const shown = new Set();
        let cursor = data.nextAfter;
        let draft;
        function appendVariant(variant, first = false) {
          if (shown.has(variant.id)) return;
          shown.add(variant.id);
          const card = variantCard(variant, shop, currencies);
          if (first) variants.prepend(card);
          else variants.append(card);
        }

        const addVariant = editor('Variant qo‘shish', async (values, form) => {
          const signature = JSON.stringify(values);
          if (draft?.signature !== signature) draft = { signature, id: crypto.randomUUID() };
          const saved = await post(path + '/variants', { ...values, id: draft.id });
          draft = null;
          form.reset();
          appendVariant({ ...saved, prices: [] }, true);
          return 'Variant qo‘shildi.';
        });
        addVariant.addField('sku', 'SKU', input(64));
        addVariant.addField('size', 'Razmer', input(48));
        addVariant.addField('color', 'Rang', input(48));

        function renderReview() {
          const pending = product.moderationState === 'pending';
          const editable = product.status === 'draft' && !pending;
          nameField.value = product.name;
          nameField.readOnly = !editable;
          const reviewStatus = pending ? 'Ko‘rib chiqilmoqda' :
            product.status === 'active' ? 'Sotuvda' : 'Ko‘rib chiqishga yuborish';
          const options = [new Option('Qoralama', 'draft'), new Option('Arxivda', 'archived')];
          if (product.status !== 'archived') options.splice(1, 0, new Option(reviewStatus, 'active'));
          statusField.replaceChildren(...options);
          statusField.value = pending ? 'active' : product.status;
          reason.textContent = product.reviewReason ?? '';
          reason.hidden = !product.reviewReason;
          preview.alt = product.name;
          preview.hidden = !product.hasPhoto;
          upload.form.hidden = !editable;
          addVariant.form.hidden = !editable;
          showHeading();
        }

        const more = action('Yana variant', async () => {
          more.disabled = true;
          try {
            const page = await request(path + '?after=' + encodeURIComponent(cursor), { signal });
            for (const variant of page.variants) appendVariant(variant);
            cursor = page.nextAfter;
            more.hidden = !cursor;
          } catch {
            if (!signal.aborted) more.textContent = 'Variantlarni qayta yuklash';
          } finally {
            more.disabled = false;
          }
        }, true);
        for (const variant of data.variants) appendVariant(variant);
        more.hidden = !cursor;
        renderReview();
        content.replaceChildren(edit.form, reason, preview, upload.form, addVariant.form, variants, more);
      } catch {
        if (currentLoad === loadNumber && !signal.aborted) {
          content.replaceChildren(element('p', 'Mahsulotni yuklab bo‘lmadi. Yopib, qayta oching.'));
        }
      }
    });
    return details;
  }

  async function load(sellerId) {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    const shop = '/sellers/' + encodeURIComponent(sellerId);
    const path = shop + '/products';
    panel.replaceChildren(element('p', 'Mahsulotlar yuklanmoqda…'));
    try {
      const data = await request(path, { signal });
      if (signal.aborted) return;
      const products = element('div', undefined, 'catalog-editors');
      const empty = element('p', 'Mahsulotlar hali yo‘q.');
      const shown = new Set();
      let cursor = data.nextAfter;
      let draft;

      function appendProduct(product, first = false) {
        if (shown.has(product.id)) return;
        shown.add(product.id);
        empty.remove();
        const card = productCard(product, shop, data.currencies, signal);
        if (first) {
          products.prepend(card);
          card.open = true;
        } else products.append(card);
      }
      const add = editor('Mahsulot qo‘shish', async ({ name }, form) => {
        if (draft?.name !== name) draft = { name, id: crypto.randomUUID() };
        const saved = await post(path, draft);
        draft = null;
        form.reset();
        appendProduct(saved, true);
        return 'Mahsulot qo‘shildi.';
      });
      add.addField('name', 'Yangi mahsulot nomi', input(120));
      const more = action('Yana mahsulot', async () => {
        more.disabled = true;
        try {
          const page = await request(path + '?after=' + encodeURIComponent(cursor), { signal });
          for (const product of page.products) appendProduct(product);
          cursor = page.nextAfter;
          more.hidden = !cursor;
        } catch {
          if (!signal.aborted) more.textContent = 'Mahsulotlarni qayta yuklash';
        } finally {
          more.disabled = false;
        }
      }, true);
      if (!data.products.length) products.append(empty);
      for (const product of data.products) appendProduct(product);
      more.hidden = !cursor;
      panel.replaceChildren(add.form, products, more);
      panel.classList.add('catalog-editors');
    } catch {
      if (!signal.aborted) panel.replaceChildren(action('Mahsulotlarni qayta yuklash', () => load(sellerId), true));
    }
  }

  return { load };
}
