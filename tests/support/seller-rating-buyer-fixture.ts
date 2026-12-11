import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { offerTitleSearchText } from '../../src/modules/offers/title/offer-title';

export function buyerRatingFixture(pool: Pool) {
  const sellerId = randomUUID();
  const pointId = randomUUID();
  const offerId = randomUUID();
  const cardId = randomUUID();
  const title = 'Персики янтарные';
  const buyers: string[] = [];

  async function createUser() {
    const id = randomUUID();
    buyers.push(id);
    const phone = `+770${randomInt(10 ** 8).toString().padStart(8, '0')}`;
    await pool.query("INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, now() - interval '30 days')", [id, phone]);
    return id;
  }

  return {
    sellerId,
    pointId,
    offerId,
    title,
    async create(now: Date) {
      await pool.query('INSERT INTO sellers (id, display_name) VALUES ($1, $2)', [sellerId, 'Сад Алатау']);
      await pool.query(
        "INSERT INTO locations (id, seller_id, name, address_text, type) VALUES ($1, $2, $3, $4, 'shop')",
        [pointId, sellerId, 'Фруктовая лавка', 'Алматы, улица Абая, 50'],
      );
      await pool.query(
        `INSERT INTO offers (id, seller_id, location_id, card_id, price_amount, price_currency, price_unit_code,
                             status, last_confirmed_at, title, title_search)
         VALUES ($1, $2, $3, $4, 1250, 'KZT', 'kg', 'active', $5, $6, $7)`,
        [offerId, sellerId, pointId, cardId, now, title, offerTitleSearchText(title)],
      );
    },
    async answer(outcome: 'matched' | 'problem', serverVisitSignal: boolean, options: { exclude?: boolean } = {}) {
      const buyerId = await createUser();
      const { rows: [answer] } = await pool.query<{ id: string }>(
        `INSERT INTO visit_outcomes (offer_id, card_id, location_id, seller_id, card_version,
                                    outcome, reason, reporter_user_id, visitor_key_hash, is_verified,
                                    server_visit_signal, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10, now() - interval '4 days')
         RETURNING id`,
        [offerId, cardId, pointId, sellerId, 'a'.repeat(64), outcome,
          outcome === 'problem' ? 'out_of_stock' : null, buyerId, randomBytes(32).toString('hex'), serverVisitSignal],
      );
      if (options.exclude) {
        const operatorId = await createUser();
        await pool.query(
          'INSERT INTO visit_outcome_rating_exclusions (outcome_id, operator_user_id, rationale) VALUES ($1, $2, $3)',
          [answer.id, operatorId, 'Покупатель перепутал точку'],
        );
      }
    },
    async remove() {
      await pool.query('DELETE FROM offers WHERE id = $1', [offerId]);
      await pool.query('DELETE FROM locations WHERE id = $1', [pointId]);
      await pool.query('DELETE FROM sellers WHERE id = $1', [sellerId]);
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [buyers]);
    },
  };
}
