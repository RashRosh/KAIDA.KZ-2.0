import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { NextRequest } from 'next/server';
import type { Database } from '../../src/db/client';
import { createDatabase } from '../../src/db/client';
import { randomUUID } from 'node:crypto';
import { POST as postBatchChangeSet } from '../../src/app/api/seller/change-sets/batch/route';
import { POST as postOfferManagementChangeSet } from '../../src/app/api/seller/offers/[id]/change-sets/route';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { createOwnedLocation } from '../../src/modules/locations/application/create-owned-location';
import { loadReport, loadReportContext, resolveReport, submitReport } from '../../src/modules/moderation/application/offer-reports';
import { removeCard } from '../../src/modules/moderation/application/operator-post-check';
import { submitReportSchema } from '../../src/modules/moderation/contracts/report.contract';
import { listOwnedOffers } from '../../src/modules/offers/application/list-owned-offers';
import { createCardChangeSet, updateCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { createBatchSellerChangeSet } from '../../src/modules/seller-input/application/create-batch-seller-change-set';
import { createOfferManagementChangeSet } from '../../src/modules/seller-input/application/create-offer-management-change-set';
import { reconfirmCards, undoReconfirmations } from '../../src/modules/seller-input/application/reconfirm-actuality';
import { cardCreateBodySchema, cardUpdateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { CardRemovedByOperatorError } from '../../src/modules/moderation/contracts/moderation.contract';
import { applySellerTextInput, proposeTextPrices, proposeTextUnified } from '../../src/modules/seller-text-input/application/apply-seller-text-input';
import { TextPriceChangedError } from '../../src/modules/seller-text-input/contracts/seller-text-input.contract';
import { purgeExpiredSubmissions } from '../../src/modules/seller-text-input/infrastructure/text-submissions.repository';
import { OfferChangedError } from '../../src/modules/seller-input/contracts/seller-change-set.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase, testDatabaseUrl } from './database';

// O-CONCURRENCY-AUDIT (step 3.4) & concurrency-f1-lock: pairs found by the audit. Each race is forced into one order by
// a lock that the test holds, so the result does not depend on timing.

let db: Database;
let pool: Pool;
let testDbUrl: string;
const originalDatabaseUrl = process.env.DATABASE_URL;

// Recomputed per test as a recent past timestamp (1 h ago, never in the future) so offers published via `clock` stay
// fresh (< archiveHours = 336 h) even inside internal lookups that compare against wall-clock `now()`, while remaining
// strictly before DB `clock_timestamp()` writes (e.g. operator removals).
const recentPastTimestamp = () => new Date(Math.floor(Date.now() / 1000) * 1000 - 60 * 60 * 1000);
let T0 = recentPastTimestamp();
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
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [[SELLER.id, OPERATOR.id, BUYER.id]]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [[SELLER.id, OPERATOR.id, BUYER.id], [SELLER.phone, OPERATOR.phone, BUYER.phone]]);
}

async function prepare() {
  T0 = recentPastTimestamp();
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

// Waits until at least `count` other backends are blocked on this card's moderation lock.
async function waitForCardLockWaiter(cardId: string, count = 1) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const waiting = await pool.query(
      `SELECT count(*)::int AS n FROM pg_locks l
        WHERE l.locktype = 'advisory' AND NOT l.granted
          AND ((l.classid::bigint << 32) | l.objid::bigint) = (hashtextextended($1, 0) & x'ffffffffffffffff'::bigint)`,
      [`moderation-card:${cardId}`],
    );
    if (waiting.rows[0].n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`fewer than ${count} backends wait for the card lock`);
}

// Waits until another backend is blocked on trigger 0038's lock_card_removal_state(cardId),
// which runs AFTER INSERT INTO offer_card_removals (clock_timestamp() already written) and BEFORE COMMIT.
async function waitForCardRemovalTriggerWaiter(cardId: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const waiting = await pool.query(
      `SELECT count(*)::int AS n FROM pg_locks l
        WHERE l.locktype = 'advisory' AND NOT l.granted AND l.objsubid = 2
          AND (l.classid::bigint & x'ffffffff'::bigint) = (hashtext('kaida:card-removal')::bigint & x'ffffffff'::bigint)
          AND (l.objid::bigint & x'ffffffff'::bigint) = (hashtext($1)::bigint & x'ffffffff'::bigint)`,
      [cardId],
    );
    if (waiting.rows[0].n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('nobody waits for the kaida:card-removal trigger lock');
}

function isDeadlockError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; cause?: unknown };
  return candidate.code === '40P01' || isDeadlockError(candidate.cause);
}

async function assertRemovalActive(cardId: string) {
  const log = await pool.query('SELECT cleared_at FROM offer_card_removals WHERE card_id=$1', [cardId]);
  expect(log.rows).toEqual([{ cleared_at: null }]);
  const hidden = await pool.query('SELECT bool_and(is_operator_removed) AS removed FROM offers WHERE card_id=$1', [cardId]);
  expect(hidden.rows[0].removed).toBe(true);
}

// Freezes removeCard strictly between insertRemoval (clock_timestamp()) and COMMIT by holding
// trigger 0038's kaida:card-removal advisory lock, runs the seller proposal concurrently,
// releases the removal to commit, and returns whether the proposal waited on lockCards and its outcome.
async function runInRemovalCommitWindow<T>(
  cardId: string,
  runProposal: (sellerDb: Database) => Promise<T>,
): Promise<{ waitedForCardLock: boolean; result: { ok: true; value: T } | { ok: false; error: unknown } }> {
  const operator = createDatabase(testDbUrl);
  const seller = createDatabase(testDbUrl);
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query(`SELECT pg_advisory_xact_lock(hashtext('kaida:card-removal'), hashtext($1))`, [cardId]);
    const removing = removeCard(OPERATOR.id, cardId, { reason: 'photo_mismatch', comment: null }, { database: operator.db, pushSender: null });
    await waitForCardRemovalTriggerWaiter(cardId);

    const proposalResult = runProposal(seller.db).then(
      (value): { ok: true; value: T } => ({ ok: true, value }),
      (error: unknown): { ok: false; error: unknown } => ({ ok: false, error }),
    );
    const race = await Promise.race([
      proposalResult.then(() => 'finished_early' as const),
      waitForCardLockWaiter(cardId).then(() => 'waited_for_lock' as const),
    ]);
    await holder.query('COMMIT');
    await removing;
    return { waitedForCardLock: race === 'waited_for_lock', result: await proposalResult };
  } finally {
    await holder.query('ROLLBACK').catch(() => undefined);
    holder.release();
    await operator.pool.end();
    await seller.pool.end();
  }
}

async function createSellerSessionToken() {
  const token = randomUUID();
  await pool.query(
    "INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1, $2, $3, now(), now() + interval '1 day')",
    [randomUUID(), SELLER.id, digestSessionToken(token)],
  );
  return token;
}

beforeAll(async () => {
  testDbUrl = testDatabaseUrl();
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
  process.env.DATABASE_URL = testDbUrl;
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

describe('operator removal ↔ seller proposal', () => {
  it('a proposal queued behind an operator removal on the card lock is refused and never clears the removal', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит курага', point);
    const offers = (await listOwnedOffers(SELLER.id, { database: db, clock })).filter((offer) => offer.cardId === cardId);
    const operator = createDatabase(testDbUrl);
    const seller = createDatabase(testDbUrl);
    const holder = await pool.connect();
    let removing: Promise<unknown> | undefined;
    let proposing: Promise<unknown> | undefined;
    try {
      // Another card decision (confirmation, report resolution) holds the card lock.
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`moderation-card:${cardId}`]);
      removing = removeCard(OPERATOR.id, cardId, { reason: 'photo_mismatch', comment: null }, { database: operator.db, pushSender: null });
      await waitForCardLockWaiter(cardId, 1);
      // The Seller starts a proposal while the removal waits for the card lock; it queues behind the removal.
      proposing = settled(updateCardChangeSet(SELLER.id, cardId, cardUpdateBodySchema.parse({
        ...base, title: 'Аудит курага старая', price: '3100',
        offers: offers.map((offer) => ({ offerId: offer.id, revision: offer.revision, applyPrice: true })),
        addPoints: [],
      }), { database: seller.db }));
      await waitForCardLockWaiter(cardId, 2);
      await holder.query('COMMIT');
      await removing;

      expect(await proposing).toBeInstanceOf(OfferChangedError);
      await assertRemovalActive(cardId);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      await Promise.allSettled([removing, proposing]);
      holder.release();
      await operator.pool.end();
      await seller.pool.end();
    }
  });

  it('a proposal committed just before removeCard is refused on confirm and does not clear the removal', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит курага до снятия', point);
    const stale = await updateProposal(cardId, 'Аудит курага правка до снятия');
    await removeCard(OPERATOR.id, cardId, { reason: 'photo_mismatch', comment: null }, { database: db, pushSender: null });

    await expect(confirmSellerChangeSet(SELLER.id, stale.id, { database: db, clock })).rejects.toBeInstanceOf(OfferChangedError);
    await assertRemovalActive(cardId);
  });

  it('deliberate republish started after removeCard commits still clears the removal', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит курага возврат', point);
    await removeCard(OPERATOR.id, cardId, { reason: 'photo_mismatch', comment: null }, { database: db, pushSender: null });
    await assertRemovalActive(cardId);

    const republish = await updateProposal(cardId, 'Аудит курага исправлена');
    const confirmed = await confirmSellerChangeSet(SELLER.id, republish.id, { database: db, clock });
    expect(confirmed.status).toBe('confirmed');
    const log = await pool.query('SELECT cleared_at, cleared_by_change_set_id FROM offer_card_removals WHERE card_id=$1', [cardId]);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0].cleared_at).not.toBeNull();
    expect(log.rows[0].cleared_by_change_set_id).toBe(republish.id);
    const hidden = await pool.query('SELECT bool_or(is_operator_removed) AS removed FROM offers WHERE card_id=$1', [cardId]);
    expect(hidden.rows[0].removed).toBe(false);
  });

  it('F-1 window [insertRemoval, COMMIT]: updateCardChangeSet waits on lockCards and rejects with OfferChangedError', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит окно редактор', point);
    const offers = (await listOwnedOffers(SELLER.id, { database: db, clock })).filter((offer) => offer.cardId === cardId);

    const { waitedForCardLock, result } = await runInRemovalCommitWindow(cardId, (sellerDb) =>
      updateCardChangeSet(SELLER.id, cardId, cardUpdateBodySchema.parse({
        ...base, title: 'Аудит окно редактор новая', price: '3100',
        offers: offers.map((offer) => ({ offerId: offer.id, revision: offer.revision, applyPrice: true })),
        addPoints: [],
      }), { database: sellerDb }),
    );

    expect(waitedForCardLock).toBe(true);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBeInstanceOf(OfferChangedError);
    await assertRemovalActive(cardId);
  });

  it('F-1 window [insertRemoval, COMMIT]: createOfferManagementChangeSet and its HTTP route reject with 409 OFFER_CHANGED', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит окно одиночное', point);
    const offer = (await listOwnedOffers(SELLER.id, { database: db, clock })).find((candidate) => candidate.cardId === cardId)!;

    const direct = await runInRemovalCommitWindow(cardId, (sellerDb) =>
      createOfferManagementChangeSet(SELLER.id, offer.id, {
        action: 'update_offer',
        price: { amount: '3200', unit: { code: 'kg' } },
        sellerComment: 'Аудит',
      }, { database: sellerDb }),
    );
    expect(direct.waitedForCardLock).toBe(true);
    expect(direct.result.ok).toBe(false);
    if (!direct.result.ok) expect(direct.result.error).toBeInstanceOf(OfferChangedError);
    await assertRemovalActive(cardId);

    // HTTP route mapping check on a fresh card in the same [insertRemoval, COMMIT] window.
    const routeCardId = await publishCard('Аудит окно одиночное HTTP', point);
    const routeOffer = (await listOwnedOffers(SELLER.id, { database: db, clock })).find((candidate) => candidate.cardId === routeCardId)!;
    const token = await createSellerSessionToken();
    const viaHttp = await runInRemovalCommitWindow(routeCardId, () =>
      postOfferManagementChangeSet(
        new NextRequest(`http://localhost/api/seller/offers/${routeOffer.id}/change-sets`, {
          method: 'POST',
          headers: { cookie: `${SESSION_COOKIE_NAME}=${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_offer',
            price: { amount: '3300', unit: { code: 'kg' } },
            sellerComment: 'Аудит',
          }),
        }),
        { params: Promise.resolve({ id: routeOffer.id }) },
      ),
    );
    expect(viaHttp.waitedForCardLock).toBe(true);
    expect(viaHttp.result.ok).toBe(true);
    if (viaHttp.result.ok) {
      expect(viaHttp.result.value.status).toBe(409);
      const body = await viaHttp.result.value.json();
      expect(body.error?.code).toBe('OFFER_CHANGED');
    }
    await assertRemovalActive(routeCardId);
  });

  it('F-1 window [insertRemoval, COMMIT]: createBatchSellerChangeSet and its HTTP route reject with 409 OFFER_CHANGED', async () => {
    const point = await prepare();
    const cardA = await publishCard('Аудит окно пакет А', point);
    const cardB = await publishCard('Аудит окно пакет Б', point);
    const offers = await listOwnedOffers(SELLER.id, { database: db, clock });
    const offerA = offers.find((candidate) => candidate.cardId === cardA)!;
    const offerB = offers.find((candidate) => candidate.cardId === cardB)!;

    const direct = await runInRemovalCommitWindow(cardA, (sellerDb) =>
      createBatchSellerChangeSet(SELLER.id, {
        items: [
          { action: 'update_offer', offerId: offerB.id, price: { amount: '3250', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
          { action: 'update_offer', offerId: offerA.id, price: { amount: '3200', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
        ],
      }, { database: sellerDb }),
    );
    expect(direct.waitedForCardLock).toBe(true);
    expect(direct.result.ok).toBe(false);
    if (!direct.result.ok) expect(direct.result.error).toBeInstanceOf(OfferChangedError);
    await assertRemovalActive(cardA);

    // HTTP route mapping check on a fresh pair in the same [insertRemoval, COMMIT] window.
    const routeCardA = await publishCard('Аудит окно пакет HTTP А', point);
    const routeCardB = await publishCard('Аудит окно пакет HTTP Б', point);
    const routeOffers = await listOwnedOffers(SELLER.id, { database: db, clock });
    const routeOfferA = routeOffers.find((candidate) => candidate.cardId === routeCardA)!;
    const routeOfferB = routeOffers.find((candidate) => candidate.cardId === routeCardB)!;
    const token = await createSellerSessionToken();
    const viaHttp = await runInRemovalCommitWindow(routeCardA, () =>
      postBatchChangeSet(
        new NextRequest('http://localhost/api/seller/change-sets/batch', {
          method: 'POST',
          headers: { cookie: `${SESSION_COOKIE_NAME}=${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [
              { action: 'update_offer', offerId: routeOfferB.id, price: { amount: '3350', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
              { action: 'update_offer', offerId: routeOfferA.id, price: { amount: '3300', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
            ],
          }),
        }),
      ),
    );
    expect(viaHttp.waitedForCardLock).toBe(true);
    expect(viaHttp.result.ok).toBe(true);
    if (viaHttp.result.ok) {
      expect(viaHttp.result.value.status).toBe(409);
      const body = await viaHttp.result.value.json();
      expect(body.error?.code).toBe('OFFER_CHANGED');
    }
    await assertRemovalActive(routeCardA);
  });

  it('F-1 window [insertRemoval, COMMIT]: proposeTextPrices waits on lockCards and rejects with TextPriceChangedError', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит курага текст цена', point);
    const offer = (await listOwnedOffers(SELLER.id, { database: db, clock })).find((candidate) => candidate.cardId === cardId)!;
    const review = await applySellerTextInput(SELLER.id, 'Аудит курага текст цена 3500 за кг.', {
      database: db, env: { SELLER_TEXT_INPUT: 'fake' }, locationId: point, clock,
    });
    const heldLine = review.held.find((line) => line.candidates.some((candidate) => candidate.offerId === offer.id))!;
    expect(heldLine).toBeDefined();

    const { waitedForCardLock, result } = await runInRemovalCommitWindow(cardId, (sellerDb) =>
      proposeTextPrices(SELLER.id, review.inputId, {
        lines: [{
          index: heldLine.index,
          shown: heldLine.candidates.map((candidate) => ({ offerId: candidate.offerId, revision: candidate.revision })),
          offerId: offer.id,
          price: '3500',
        }],
      }, { database: sellerDb, clock }),
    );

    expect(waitedForCardLock).toBe(true);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBeInstanceOf(TextPriceChangedError);
    await assertRemovalActive(cardId);
  });

  it('F-1 window [insertRemoval, COMMIT]: proposeTextUnified waits on lockCards and rejects with TextPriceChangedError', async () => {
    const point = await prepare();
    const cardId = await publishCard('Аудит курага текст единый', point);
    const offer = (await listOwnedOffers(SELLER.id, { database: db, clock })).find((candidate) => candidate.cardId === cardId)!;
    const review = await applySellerTextInput(SELLER.id, 'Аудит курага текст единый 3600 за кг.', {
      database: db, env: { SELLER_TEXT_INPUT: 'fake' }, locationId: point, clock,
    });
    const heldLine = review.held.find((line) => line.candidates.some((candidate) => candidate.offerId === offer.id))!;
    expect(heldLine).toBeDefined();

    const { waitedForCardLock, result } = await runInRemovalCommitWindow(cardId, (sellerDb) =>
      proposeTextUnified(SELLER.id, review.inputId, {
        drafts: [],
        held: [{
          index: heldLine.index,
          shown: heldLine.candidates.map((candidate) => ({ offerId: candidate.offerId, revision: candidate.revision })),
          offerId: offer.id,
          price: '3600',
        }],
        availability: [],
      }, { database: sellerDb, clock }),
    );

    expect(waitedForCardLock).toBe(true);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBeInstanceOf(TextPriceChangedError);
    await assertRemovalActive(cardId);
  });
});

describe('deadlock freedom under multi-card proposals, removal, report and undo', () => {
  it('opposite-order batch proposals [A, B] and [B, A] with concurrent removeCard complete without deadlock (40P01)', async () => {
    const point = await prepare();
    const cardA = await publishCard('Дедлок пакет А', point);
    const cardB = await publishCard('Дедлок пакет Б', point);
    const [lowCard, highCard] = cardA < cardB ? [cardA, cardB] : [cardB, cardA];
    const offers = await listOwnedOffers(SELLER.id, { database: db, clock });
    const lowOffer = offers.find((candidate) => candidate.cardId === lowCard)!;
    const highOffer = offers.find((candidate) => candidate.cardId === highCard)!;

    const batch1Db = createDatabase(testDbUrl);
    const batch2Db = createDatabase(testDbUrl);
    const operatorDb = createDatabase(testDbUrl);
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`moderation-card:${lowCard}`]);

      const batchAB = settled(createBatchSellerChangeSet(SELLER.id, {
        items: [
          { action: 'update_offer', offerId: lowOffer.id, price: { amount: '3100', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
          { action: 'update_offer', offerId: highOffer.id, price: { amount: '3200', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
        ],
      }, { database: batch1Db.db }));
      const batchBA = settled(createBatchSellerChangeSet(SELLER.id, {
        items: [
          { action: 'update_offer', offerId: highOffer.id, price: { amount: '3300', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
          { action: 'update_offer', offerId: lowOffer.id, price: { amount: '3400', unit: { code: 'kg' } }, sellerComment: 'Аудит' },
        ],
      }, { database: batch2Db.db }));
      const removing = settled(removeCard(OPERATOR.id, highCard, { reason: 'other', comment: null }, { database: operatorDb.db, pushSender: null }));

      await waitForCardLockWaiter(lowCard, 2);
      await holder.query('COMMIT');

      const outcomes = await Promise.all([batchAB, batchBA, removing]);
      for (const outcome of outcomes) expect(isDeadlockError(outcome)).toBe(false);
      expect(outcomes[2]).toBeNull();
      await assertRemovalActive(highCard);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await batch1Db.pool.end();
      await batch2Db.pool.end();
      await operatorDb.pool.end();
    }
  });

  it('concurrent card/offer/text proposals, report resolution, buyer report and undoReconfirmations finish without deadlock (40P01)', async () => {
    const first = await prepare();
    const second = (await createOwnedLocation(SELLER.id, { name: 'Аудит Б', type: 'shop', addressText: 'Almaty audit B' }, { database: db })).id;
    const cardId = await publishCard('Дедлок микс финики', first, second);
    const offers = (await listOwnedOffers(SELLER.id, { database: db, clock })).filter((candidate) => candidate.cardId === cardId);
    const offerFirst = offers.find((candidate) => candidate.location.id === first)!;
    expect(offerFirst).toBeDefined();
    await pool.query("UPDATE offers SET last_confirmed_at = $2::timestamptz - interval '3 days' WHERE card_id=$1", [cardId, T0]);
    const reconfirmed = await reconfirmCards(SELLER.id, [cardId], { database: db, clock });
    const freshOffers = (await listOwnedOffers(SELLER.id, { database: db, clock })).filter((candidate) => candidate.cardId === cardId);

    const reportCtx = await loadReportContext(offerFirst!.id, 'ru', { database: db, clock });
    const submitted = await submitReport(BUYER.id, submitReportSchema.parse({
      submissionId: randomUUID(), offerId: offerFirst!.id, version: reportCtx.evidence.version, locale: 'ru', reason: 'price_mismatch', text: 'Цена другая',
    }), { database: db, clock });
    const reportDetail = await loadReport(submitted.receipt, { database: db, clock });

    const review = await applySellerTextInput(SELLER.id, 'Дедлок микс финики 3700 за кг.', {
      database: db, env: { SELLER_TEXT_INPUT: 'fake' }, locationId: first, clock,
    });
    const heldLine = review.held.find((line) => line.candidates.some((candidate) => candidate.offerId === offerFirst!.id))!;

    const dbs = Array.from({ length: 6 }, () => createDatabase(testDbUrl));
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`moderation-card:${cardId}`]);

      const tasks = [
        settled(updateCardChangeSet(SELLER.id, cardId, cardUpdateBodySchema.parse({
          ...base, title: 'Дедлок микс финики правка', price: '3150',
          offers: freshOffers.map((candidate) => ({ offerId: candidate.id, revision: candidate.revision, applyPrice: true })),
          addPoints: [],
        }), { database: dbs[0]!.db })),
        settled(createOfferManagementChangeSet(SELLER.id, offerFirst!.id, {
          action: 'update_offer', price: { amount: '3160', unit: { code: 'kg' } }, sellerComment: 'Аудит',
        }, { database: dbs[1]!.db })),
        settled(proposeTextUnified(SELLER.id, review.inputId, {
          drafts: [],
          held: [{
            index: heldLine.index,
            shown: heldLine.candidates.map((candidate) => ({ offerId: candidate.offerId, revision: candidate.revision })),
            offerId: offerFirst!.id,
            price: '3700',
          }],
          availability: [],
        }, { database: dbs[2]!.db, clock })),
        settled(resolveReport(OPERATOR.id, submitted.receipt, {
          token: reportDetail.current!.token, disposition: 'removed', reason: 'photo_mismatch', sellerComment: '', rationale: '',
        }, { database: dbs[3]!.db, clock })),
        settled(submitReport(BUYER.id, submitReportSchema.parse({
          submissionId: randomUUID(), offerId: offerFirst!.id, version: reportCtx.evidence.version, locale: 'ru', reason: 'price_mismatch', text: 'Повторная жалоба',
        }), { database: dbs[4]!.db, clock })),
        settled(undoReconfirmations(SELLER.id, [reconfirmed.id], { database: dbs[5]!.db, clock })),
      ];

      await waitForCardLockWaiter(cardId, 4);
      await holder.query('COMMIT');

      const outcomes = await Promise.all(tasks);
      for (const outcome of outcomes) expect(isDeadlockError(outcome)).toBe(false);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await Promise.all(dbs.map((conn) => conn.pool.end()));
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

    const seller = createDatabase(testDbUrl);
    const buyer = createDatabase(testDbUrl);
    const holder = await pool.connect();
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
    const operator = createDatabase(testDbUrl);
    const seller = createDatabase(testDbUrl);
    const holder = await pool.connect();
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

    const confirmer = createDatabase(testDbUrl);
    const purger = createDatabase(testDbUrl);
    const holder = await pool.connect();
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
