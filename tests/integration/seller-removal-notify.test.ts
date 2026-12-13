import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import { removeCard, restoreCard } from '../../src/modules/moderation/application/operator-post-check';
import { listOwnedOffers } from '../../src/modules/offers/application/list-owned-offers';
import type { PushResult, PushTarget } from '../../src/modules/reminders/application/run-actuality-reminders';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase } from './database';

// seller-removal-notify §acceptance: a new removal sends one push to every device of the Seller's login; a repeated
// removal sends nothing; a gone subscription is dropped; a failing push service never fails the removal.

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];

const T0 = new Date('2026-12-12T06:00:00.000Z');
const clock = () => T0;
const SELLER = { id: '7a000000-0000-4000-8000-000000000001', phone: '+77010007801' };
const OPERATOR = { id: '7a000000-0000-4000-8000-000000000002', phone: '+77010007802' };
const DEVICES = [
  { endpoint: 'https://push.invalid/removal-notify/1', p256dh: 'p1', auth: 'a1' },
  { endpoint: 'https://push.invalid/removal-notify/2', p256dh: 'p2', auth: 'a2' },
];

async function cleanup() {
  const sellers = `SELECT id FROM sellers WHERE owner_user_id='${SELLER.id}'`;
  await pool.query('DELETE FROM push_subscriptions WHERE user_id=$1', [SELLER.id]);
  await pool.query(`DELETE FROM offer_card_removals WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets s ON s.id=i.change_set_id WHERE s.seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${sellers})`);
  await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [SELLER.id]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [[SELLER.id, OPERATOR.id], [SELLER.phone, OPERATOR.phone]]);
}

async function publishCard(title: string) {
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,$3),($4,$5,$3)', [SELLER.id, SELLER.phone, T0, OPERATOR.id, OPERATOR.phone]);
  const seller = await setupSeller(SELLER.id, {
    seller: { displayName: 'Removal notify seller' },
    location: { name: 'Снятие А', type: 'shop', addressText: 'Almaty A' },
  }, { database: db });
  const proposal = await createCardChangeSet(SELLER.id, cardCreateBodySchema.parse({
    productId: null, unit: { code: 'kg' }, pack: null, sellerComment: null, photoIds: [],
    title, price: '3000', points: [{ locationId: seller.locations[0]!.id }],
  }), { database: db });
  await confirmSellerChangeSet(SELLER.id, proposal.id, { database: db, clock });
  const offers = await listOwnedOffers(SELLER.id, { database: db, clock });
  for (const device of DEVICES) {
    await pool.query('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4)', [SELLER.id, device.endpoint, device.p256dh, device.auth]);
  }
  return offers[0]!.cardId;
}

function recordingSender(results: Record<string, PushResult | 'throw'> = {}) {
  const calls: { target: PushTarget; payload: Record<string, string> }[] = [];
  const send = async (target: PushTarget, payload: string): Promise<PushResult> => {
    calls.push({ target, payload: JSON.parse(payload) });
    const result = results[target.endpoint] ?? 'ok';
    if (result === 'throw') throw new Error('push service down');
    return result;
  };
  return { send, calls };
}

async function subscriptionCount() {
  return (await pool.query('SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id=$1', [SELLER.id])).rows[0].n as number;
}

beforeAll(async () => {
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
});

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('push to the Seller when the operator removes a card', () => {
  it('sends once per new removal to every device; a repeated removal sends nothing', async () => {
    const cardId = await publishCard('Снятие курага');
    const sender = recordingSender();
    const removed = await removeCard(OPERATOR.id, cardId, { reason: 'photo_mismatch', comment: null }, { database: db, pushSender: sender.send });
    expect(removed.removal?.reason).toBe('photo_mismatch');
    expect(sender.calls.map((call) => call.target.endpoint).sort()).toEqual(DEVICES.map((device) => device.endpoint).sort());
    expect(sender.calls[0]!.payload).toMatchObject({
      title: 'Карточка снята оператором',
      body: '«Снятие курага» скрыта от покупателей. Откройте, чтобы исправить и вернуть на витрину.',
      url: `/seller?card=${cardId}`,
    });

    await removeCard(OPERATOR.id, cardId, { reason: 'other', comment: null }, { database: db, pushSender: sender.send });
    expect(sender.calls).toHaveLength(2);

    // After a return, a new removal is a new event and notifies again.
    await restoreCard(OPERATOR.id, cardId, { database: db });
    await removeCard(OPERATOR.id, cardId, { reason: 'other', comment: null }, { database: db, pushSender: sender.send });
    expect(sender.calls).toHaveLength(4);
  });

  it('drops a gone subscription and keeps the live one', async () => {
    const cardId = await publishCard('Снятие инжир');
    const sender = recordingSender({ [DEVICES[0]!.endpoint]: 'gone' });
    await removeCard(OPERATOR.id, cardId, { reason: 'other', comment: null }, { database: db, pushSender: sender.send });
    expect(await subscriptionCount()).toBe(1);
    const left = await pool.query('SELECT endpoint FROM push_subscriptions WHERE user_id=$1', [SELLER.id]);
    expect(left.rows[0].endpoint).toBe(DEVICES[1]!.endpoint);
  });

  it('removes the card even when the push service fails or push is off', async () => {
    const cardId = await publishCard('Снятие финики');
    const sender = recordingSender({ [DEVICES[0]!.endpoint]: 'throw', [DEVICES[1]!.endpoint]: 'failed' });
    const removed = await removeCard(OPERATOR.id, cardId, { reason: 'contacts_or_ads', comment: null }, { database: db, pushSender: sender.send });
    expect(removed.removal?.reason).toBe('contacts_or_ads');
    expect(await subscriptionCount()).toBe(2);

    await restoreCard(OPERATOR.id, cardId, { database: db });
    const off = await removeCard(OPERATOR.id, cardId, { reason: 'other', comment: null }, { database: db, pushSender: null });
    expect(off.removal?.reason).toBe('other');
  });
});
