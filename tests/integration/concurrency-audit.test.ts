import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { Database } from '../../src/db/client';
import { createDatabase } from '../../src/db/client';
import { randomUUID } from 'node:crypto';
import { createOwnedLocation } from '../../src/modules/locations/application/create-owned-location';
import { loadReportContext, submitReport } from '../../src/modules/moderation/application/offer-reports';
import { removeCard } from '../../src/modules/moderation/application/operator-post-check';
import { submitReportSchema } from '../../src/modules/moderation/contracts/report.contract';
import { listOwnedOffers } from '../../src/modules/offers/application/list-owned-offers';
import { createCardChangeSet, updateCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { reconfirmCards, undoReconfirmations } from '../../src/modules/seller-input/application/reconfirm-actuality';
import { cardCreateBodySchema, cardUpdateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { CardRemovedByOperatorError } from '../../src/modules/moderation/contracts/moderation.contract';
import { applySellerTextInput, proposeTextUnified } from '../../src/modules/seller-text-input/application/apply-seller-text-input';
import { purgeExpiredSubmissions } from '../../src/modules/seller-text-input/infrastructure/text-submissions.repository';
import { OfferChangedError } from '../../src/modules/seller-input/contracts/seller-change-set.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase, testDatabaseUrl } from './database';

// O-CONCURRENCY-AUDIT (step 3.4): pairs found by the audit. Each race is forced into one order by a lock that the
// test holds, so the result does not depend on timing.

let db: Database;
let pool: Pool;

const T0 = new Date('2026-12-17T06:00:00.000Z');
const clock = () => T0;
const SELLER = { id: '34000000-0000-4000-8000-000000000001', phone: '+77010003401' };
const OPERATOR = { id: '34000000-0000-4000-8000-000000000002', phone: '+77010003402' };
const BUYER = { id: '34000000-0000-4000-8000-000000000003', phone: '+77010003403' };
const base = { productId: null, unit: { code: 'kg' }, pack: null, sellerComment: 'Аудит', photoIds: [] };

async function cleanup() {
  const sellers = `SELECT id FROM sellers WHERE owner_user_id='${SELLER.id}'`;
  await pool.query('DELETE FROM offer_report_receipts WHERE user_id=$1', [BUYER.id]);
  await pool.query('DELETE FROM offer_reports WHERE reporter_user_id=$1', [BUYER.id]);
  await pool.query(`DELETE FROM offer_card_removals WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets s ON s.id=i.change_set_id WHERE s.seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM seller_text_submissions WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM offer_drafts WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${sellers})`);
  await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [SELLER.id]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [[SELLER.id, OPERATOR.id, BUYER.id], [SELLER.phone, OPERATOR.phone, BUYER.phone]]);
}

async function prepare() {
  await cleanup();
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,$3),($4,$5,$3),($6,$7,$3)',
    [SELLER.id, SELLER.phone, T0, OPERATOR.id, OPERATOR.phone, BUYER.id, BUYER.phone]);
  const seller = await setupSeller(SELLER.id, {
    seller: { displayName: 'Concurrency audit seller' },
    location: { name: 'Аудит А', type: 'shop', addressText: 'Almaty audit' },
  }, { database: db });
  return seller.locations[0]!.id;
}

async function publishCard(title: string, ...points: string[]) {
  const proposal = await createCardChangeSet(SELLER.id, cardCreateBodySchema.parse({
    ...base, title, price: '3000', points: points.map((locationId) => ({ locationId })),
  }), { database: db });
  await confirmSellerChangeSet(SELLER.id, proposal.id, { database: db, clock });
  return (await listOwnedOffers(SELLER.id, { database: db, clock })).find((offer) => offer.product.name === title)!.cardId;
}

async function updateProposal(cardId: string, title: string, database: Database = db) {
  const offers = (await listOwnedOffers(SELLER.id, { database, clock })).filter((offer) => offer.cardId === cardId);
  return updateCardChangeSet(SELLER.id, cardId, cardUpdateBodySchema.parse({
    ...base, title, price: '3100',
    offers: offers.map((offer) => ({ offerId: offer.id, revision: offer.revision, applyPrice: true })),
    addPoints: [],
  }), { database });
}

// Waits until this many other backends of the test database wait for a lock.
// Resolves to the error (or null) so a rejection that comes while the test awaits something else is not unhandled.
function settled(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => null, (error: unknown) => error);
}

async function waitForLockWaiters(count: number) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const waiting = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
    if (waiting.rows[0].n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`fewer than ${count} backends wait for a lock`);
}

// Waits until another backend is blocked on this card's moderation lock.
async function waitForCardLockWaiter(cardId: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const waiting = await pool.query(
      `SELECT count(*)::int AS n FROM pg_locks l
        WHERE l.locktype = 'advisory' AND NOT l.granted
          AND ((l.classid::bigint << 32) | l.objid::bigint) = (hashtextextended($1, 0) & x'ffffffffffffffff'::bigint)`,
      [`moderation-card:${cardId}`],
    );
    if (waiting.rows[0].n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('nobody waits for the card lock');
}

beforeAll(async () => {
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('operator removal ↔ seller proposal', () => {
  it('a proposal made while the removal waits for the card lock is stale and does not clear the removal', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит курага', point);
    const holder = await pool.connect();
    const operator = createDatabase(testDatabaseUrl());
    try {
      // Another card decision (confirmation, report resolution) holds the card lock.
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`moderation-card:${cardId}`]);
      const removing = removeCard(OPERATOR.id, cardId, { reason: 'photo_mismatch', comment: null }, { database: operator.db });
      await waitForCardLockWaiter(cardId);
      // The Seller makes a proposal from the card as it was before the removal, while the removal still waits.
      const stale = await updateProposal(cardId, 'Аудит курага старая');
      await holder.query('COMMIT');
      await removing;

      await expect(confirmSellerChangeSet(SELLER.id, stale.id, { database: db, clock })).rejects.toBeInstanceOf(OfferChangedError);
      const log = await pool.query('SELECT cleared_at FROM offer_card_removals WHERE card_id=$1', [cardId]);
      expect(log.rows).toEqual([{ cleared_at: null }]);
      const hidden = await pool.query('SELECT bool_and(is_operator_removed) AS removed FROM offers WHERE card_id=$1', [cardId]);
      expect(hidden.rows[0].removed).toBe(true);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await operator.pool.end();
    }
  });
});

describe('undo of a reconfirmation ↔ buyer report', () => {
  it('both finish: undo and report lock the points of one card in the same order', async () => {
    const first = await prepare();
    const second = (await createOwnedLocation(SELLER.id, { name: 'Аудит Б', type: 'shop', addressText: 'Almaty audit B' }, { database: db })).id;
    const cardId = await publishCard('Аудит изюм', first, second);
    const offers = (await pool.query('SELECT id FROM offers WHERE card_id=$1 ORDER BY id', [cardId])).rows.map((row) => row.id as string);
    const higher = offers[1]!;
    await pool.query("UPDATE offers SET last_confirmed_at = $2::timestamptz - interval '3 days' WHERE card_id=$1", [cardId, T0]);
    // A reconfirmation whose items come in the opposite order to the Offer ids (items are read by item id).
    let reconfirmation = '';
    for (let attempt = 0; attempt < 30 && !reconfirmation; attempt += 1) {
      const view = await reconfirmCards(SELLER.id, [cardId], { database: db, clock });
      const items = await pool.query('SELECT target_offer_id FROM seller_change_items WHERE change_set_id=$1 ORDER BY id', [view.id]);
      if (items.rows[0].target_offer_id === higher) reconfirmation = view.id;
    }
    expect(reconfirmation).not.toBe('');
    const context = await loadReportContext(offers[0]!, 'ru', { database: db, clock });

    const holder = await pool.connect();
    const seller = createDatabase(testDatabaseUrl());
    const buyer = createDatabase(testDatabaseUrl());
    try {
      // Someone briefly holds the higher point (for example a Seller edit of that point).
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM offers WHERE id=$1 FOR UPDATE', [higher]);
      const undo = undoReconfirmations(SELLER.id, [reconfirmation], { database: seller.db, clock });
      await waitForLockWaiters(1);
      const report = submitReport(BUYER.id, submitReportSchema.parse({
        submissionId: randomUUID(), offerId: offers[0]!, version: context.evidence.version, locale: 'ru', reason: 'price_mismatch', text: 'Цена другая',
      }), { database: buyer.db, clock });
      await waitForLockWaiters(2);
      await holder.query('COMMIT');

      const [undone, reported] = await Promise.allSettled([undo, report]);
      expect(reported.status).toBe('fulfilled');
      expect(undone.status).toBe('fulfilled');
      if (undone.status === 'fulfilled') expect(undone.value.undone).toHaveLength(1);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await seller.pool.end();
      await buyer.pool.end();
    }
  });
});

describe('reconfirmation ↔ operator removal', () => {
  it('a reconfirmation that passed its first check before the removal is refused and the card does not become fresh', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит финики', point);
    await pool.query("UPDATE offers SET last_confirmed_at = $2::timestamptz - interval '3 days' WHERE card_id=$1", [cardId, T0]);
    const before = (await pool.query('SELECT last_confirmed_at, revision FROM offers WHERE card_id=$1', [cardId])).rows[0];
    const holder = await pool.connect();
    const operator = createDatabase(testDatabaseUrl());
    const seller = createDatabase(testDatabaseUrl());
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`moderation-card:${cardId}`]);
      const removing = removeCard(OPERATOR.id, cardId, { reason: 'other', comment: null }, { database: operator.db });
      await waitForCardLockWaiter(cardId);
      // The reconfirmation sees no removal yet, makes its ChangeSet and waits for the card lock behind the removal.
      // Settled at once: it may reject while the test still awaits the removal.
      const reconfirming = settled(reconfirmCards(SELLER.id, [cardId], { database: seller.db, clock }));
      await waitForLockWaiters(2);
      await holder.query('COMMIT');
      await removing;
      expect(await reconfirming).toBeInstanceOf(CardRemovedByOperatorError);
      const after = (await pool.query('SELECT last_confirmed_at, revision, is_operator_removed FROM offers WHERE card_id=$1', [cardId])).rows[0];
      expect(after).toEqual({ ...before, is_operator_removed: true });
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await operator.pool.end();
      await seller.pool.end();
    }
  });
});

describe('purge of expired submissions ↔ confirmation of their proposal', () => {
  it('a confirmation that gets the submission first still refuses an expired proposal, and purge then removes it', async () => {
    const point = await prepare();
    const review = await applySellerTextInput(SELLER.id, 'Картофель 250 за кг.', { database: db, env: { SELLER_TEXT_INPUT: 'fake' }, locationId: point });
    expect(review.drafts).toHaveLength(1);
    const { changeSet } = await proposeTextUnified(SELLER.id, review.inputId, { drafts: review.drafts.map(({ id }) => id), held: [], availability: [] }, { database: db });
    await pool.query(`UPDATE seller_text_submissions SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE request_id = $1`, [review.inputId]);
    const offersBefore = (await pool.query('SELECT id, title, price_amount, revision FROM offers WHERE seller_id = (SELECT id FROM sellers WHERE owner_user_id=$1) ORDER BY id', [SELLER.id])).rows;

    const holder = await pool.connect();
    const confirmer = createDatabase(testDatabaseUrl());
    const purger = createDatabase(testDatabaseUrl());
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM seller_text_submissions WHERE request_id=$1 FOR UPDATE', [review.inputId]);
      const confirming = settled(confirmSellerChangeSet(SELLER.id, changeSet.id, { database: confirmer.db }));
      await waitForLockWaiters(1);
      const purging = purgeExpiredSubmissions(purger.db, new Date());
      await waitForLockWaiters(2);
      await holder.query('COMMIT');
      expect(await confirming).toBeInstanceOf(OfferChangedError);
      await purging;
      const left = await pool.query('SELECT count(*)::int AS n FROM seller_change_sets WHERE id=$1', [changeSet.id]);
      expect(left.rows[0].n).toBe(0);
      const offersAfter = (await pool.query('SELECT id, title, price_amount, revision FROM offers WHERE seller_id = (SELECT id FROM sellers WHERE owner_user_id=$1) ORDER BY id', [SELLER.id])).rows;
      expect(offersAfter).toEqual(offersBefore);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await confirmer.pool.end();
      await purger.pool.end();
    }
  });
});
