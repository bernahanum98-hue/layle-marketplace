import { recentAdminSession, requireAdmin } from './admin-catalog.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { restoreOrderStock } from './orders.mjs';

const batchSize = 50;
const batchesPerRun = 8;
const maxMinutes = 7 * 24 * 60;

function validMinutes(minutes) {
  return minutes === null || (Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= maxMinutes);
}

export async function reservationMarkets(request, env) {
  await requireAdmin(request, env);
  const { results } = await env.DB.prepare(`
    SELECT markets.country_code AS country, countries.name, markets.reservation_minutes AS reservationMinutes
    FROM markets JOIN countries ON countries.code = markets.country_code ORDER BY markets.country_code
  `).all();
  return json({ markets: results });
}

export async function updateReservationMarket(request, env) {
  const { id } = await requireAdmin(request, env, recentAdminSession);
  const { country, reservationMinutes, expectedMinutes } = await readJson(request);
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country) ||
      !validMinutes(reservationMinutes) || !validMinutes(expectedMinutes)) {
    throw new HttpError(400, 'invalid_reservation_settings');
  }
  const market = await env.DB.prepare(`
    UPDATE markets SET reservation_minutes = ?
    WHERE country_code = ? AND reservation_minutes IS ? AND EXISTS (
      SELECT 1 FROM users JOIN user_roles ON user_roles.user_id = users.id
      WHERE users.id = ? AND users.status = 'active' AND user_roles.role = 'admin'
    )
    RETURNING country_code AS country, reservation_minutes AS reservationMinutes
  `).bind(reservationMinutes, country, expectedMinutes, id).first();
  if (!market) throw new HttpError(409, 'reservation_settings_changed');
  return json(market);
}

export async function expireReservations(db) {
  const until = Math.floor(Date.now() / 1000);
  const expired = `
    SELECT id FROM orders WHERE status = 'pending' AND pending_expires_at <= ?
    ORDER BY pending_expires_at, id LIMIT ?
  `;
  for (let batch = 0; batch < batchesPerRun; batch++) {
    // The same capped selection and cutoff are used for both writes in one transaction.
    const [, cancelled] = await db.batch([
      restoreOrderStock(db, expired, until, batchSize),
      db.prepare(`
        UPDATE orders SET status = 'cancelled', cancellation_reason = 'expired'
        WHERE id IN (${expired})
      `).bind(until, batchSize),
    ]);
    if (cancelled.meta.changes < batchSize) break;
  }
}
