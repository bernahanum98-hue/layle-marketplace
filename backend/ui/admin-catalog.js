export async function loadModeration({ request, post, element, action }) {
  const queue = document.getElementById('moderation-queue');
  const path = '/admin/products';
  const items = element('div', undefined, 'orders');
  let cursor;

  function reviewCard(summary) {
    const card = element('article');
    const content = element('div', undefined, 'catalog-editors');
    const productPath = path + '/' + encodeURIComponent(summary.id);
    const expand = action('Ko‘rib chiqish', async () => {
      expand.disabled = true;
      try {
        const data = await request(productPath);
        const { product } = data;
        const variants = element('ul');
        const append = (entries) => {
          for (const variant of entries) variants.append(element('li', variant.sku + ' · ' + variant.size + ' · ' + variant.color));
        };
        append(data.variants);
        let next = data.nextAfter;
        const moreVariants = action('Yana variant', async () => {
          moreVariants.disabled = true;
          try {
            const page = await request(productPath + '?after=' + encodeURIComponent(next));
            append(page.variants);
            next = page.nextAfter;
            moreVariants.hidden = !next;
          } catch {
            status.textContent = 'Variantlarni yuklab bo‘lmadi.';
          } finally {
            moreVariants.disabled = false;
          }
        }, true);
        moreVariants.hidden = !next;

        const image = element('img', undefined, 'catalog-photo');
        image.hidden = !product.hasPhoto;
        image.alt = product.name;
        if (product.hasPhoto) image.src = '/api/v1' + productPath + '/image';
        const form = element('form');
        const controls = element('fieldset', undefined, 'catalog-fields');
        const label = element('label', 'Rad etish sababi');
        const reason = element('input');
        reason.maxLength = 240;
        label.append(reason);
        const status = element('p', '', 'catalog-status');
        status.setAttribute('role', 'status');
        const login = element('a', 'Email orqali qayta kiring');
        login.href = '/auth/sign-in';
        login.hidden = true;
        for (const [decision, title] of [['approved', 'Tasdiqlash'], ['rejected', 'Rad etish']]) {
          const button = element('button', title);
          button.type = 'submit';
          button.value = decision;
          controls.append(button);
        }
        controls.prepend(label);
        form.append(controls, status, login);
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (!event.submitter) return;
          const decision = event.submitter.value;
          if (decision === 'rejected' && !reason.value.trim()) {
            status.textContent = 'Rad etish sababini yozing.';
            reason.focus();
            return;
          }
          controls.disabled = true;
          status.textContent = '';
          login.hidden = true;
          try {
            await post(productPath + '/review', { decision, reason: reason.value, moderationVersion: product.moderationVersion });
            card.remove();
            feedback.textContent = decision === 'approved' ? 'Mahsulot tasdiqlandi.' : 'Mahsulot rad etildi.';
            empty.hidden = Boolean(items.children.length || cursor);
          } catch (error) {
            login.hidden = error.code !== 'reauthentication_required';
            status.textContent = login.hidden ? 'Qarorni saqlab bo‘lmadi. Navbatni yangilang.' : 'Qarorni saqlash uchun qayta kirish kerak.';
            controls.disabled = false;
          }
        });
        content.replaceChildren(image, variants, moreVariants, form);
        expand.hidden = true;
      } catch {
        content.replaceChildren(element('p', 'Mahsulot tafsilotlarini yuklab bo‘lmadi.'));
      } finally {
        expand.disabled = false;
      }
    }, true);
    card.append(element('h3', summary.name), element('p', summary.sellerName), expand, content);
    return card;
  }

  const feedback = element('p');
  feedback.setAttribute('role', 'status');
  const empty = element('p', 'Ko‘rib chiqiladigan mahsulot yo‘q.');
  empty.hidden = true;
  async function load(append = false) {
    reload.disabled = true;
    more.disabled = true;
    try {
      const page = await request(path + (append ? '?after=' + encodeURIComponent(cursor) : ''));
      if (!append) items.replaceChildren();
      items.append(...page.products.map(reviewCard));
      cursor = page.nextAfter;
      empty.hidden = Boolean(items.children.length);
      more.hidden = !cursor;
    } catch {
      feedback.textContent = 'Moderatsiya navbatini yuklab bo‘lmadi.';
    } finally {
      reload.disabled = false;
      more.disabled = false;
    }
  }
  const reload = action('Navbatni yangilash', () => load(), true);
  const more = action('Yana mahsulot', () => load(true), true);
  more.hidden = true;
  queue.replaceChildren(reload, feedback, items, empty, more);
  await load();
}
