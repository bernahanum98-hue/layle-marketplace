export async function loadReservations({ request, post, element }) {
  const panel = document.getElementById('reservation-settings');
  const path = '/admin/order-reservations';
  try {
    const { markets } = await request(path);
    if (!markets.length) {
      panel.append(element('p', 'Sozlangan bozor yo‘q.'));
      return;
    }
    const records = new Map(markets.map((market) => [market.country, market]));
    const form = element('form');
    const fields = element('fieldset', undefined, 'catalog-fields');
    const marketLabel = element('label', 'Savdo bozori');
    const market = element('select');
    market.append(...markets.map(({ name, country }) => new Option(name + ' · ' + country, country)));
    marketLabel.append(market);
    const durationLabel = element('label', 'Band qilish muddati (daqiqa)');
    const duration = element('input');
    duration.type = 'number';
    duration.min = '1';
    duration.max = '10080';
    duration.step = '1';
    durationLabel.append(duration);
    const submit = element('button', 'Muddatni saqlash');
    submit.type = 'submit';
    const status = element('p', '', 'catalog-status');
    status.setAttribute('role', 'status');
    const login = element('a', 'Email orqali qayta kiring');
    login.href = '/auth/sign-in';
    login.hidden = true;
    const sync = () => { duration.value = records.get(market.value).reservationMinutes ?? ''; };
    market.addEventListener('change', sync);
    sync();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const current = records.get(market.value);
      const reservationMinutes = duration.value === '' ? null : Number(duration.value);
      fields.disabled = true;
      login.hidden = true;
      try {
        const saved = await post(path, { country: current.country, reservationMinutes, expectedMinutes: current.reservationMinutes });
        current.reservationMinutes = saved.reservationMinutes;
        sync();
        status.textContent = 'Muddat sozlamasi saqlandi.';
      } catch (error) {
        login.hidden = error.code !== 'reauthentication_required';
        status.textContent = login.hidden ? 'Saqlab bo‘lmadi. Sahifani yangilab ko‘ring.' : 'Saqlash uchun qayta kirish kerak.';
      } finally {
        fields.disabled = false;
      }
    });
    fields.append(marketLabel, durationLabel, submit);
    form.append(fields, status, login);
    panel.append(element('p', 'Muddatsiz band qilish uchun maydonni bo‘sh qoldiring.'), form);
  } catch {
    panel.append(element('p', 'Muddat sozlamalarini yuklab bo‘lmadi.'));
  }
}
