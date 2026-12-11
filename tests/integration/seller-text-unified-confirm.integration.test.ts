import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { offerTitleSearchText } from '../../src/modules/offers/title/offer-title';
import { saveOfferDraft } from '../../src/modules/offers/drafts/offer-drafts';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import {
  applySellerTextInput, getSellerTextSubmission, proposeTextUnified,
} from '../../src/modules/seller-text-input/application/apply-seller-text-input';
import { purgeExpiredSubmissions } from '../../src/modules/seller-text-input/infrastructure/text-submissions.repository';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase } from './database';

let connection: Awaited<ReturnType<typeof connectTestDatabase>>;
const owners: string[] = [];

beforeAll(async () => { connection = await connectTestDatabase(); });

afterAll(async () => {
  if (!connection) return;
  const { pool } = connection;
  const seller = 'SELECT id FROM sellers WHERE owner_user_id = ANY($1::uuid[])';
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${seller}))`, [owners]);
  for (const table of ['seller_change_sets', 'offers', 'offer_drafts', 'locations']) {
    await pool.query(`DELETE FROM ${table} WHERE seller_id IN (${seller})`, [owners]);
  }
  await pool.query('DELETE FROM sellers WHERE owner_user_id = ANY($1::uuid[])', [owners]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [owners]);
  await pool.end();
});

async function fixture() {
  const { db: database, pool } = connection;
  const owner = randomUUID();
  owners.push(owner);
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, now())', [owner, `+7709098460${owners.length}`]);
  await setupSeller(owner, {
    seller: { displayName: 'Продавец' },
    location: { name: 'Рынок', type: 'shop', addressText: 'Алматы' },
  }, { database });
  const { rows: [{ seller_id: sellerId, id: locationId }] } = await pool.query(
    'SELECT locations.id, locations.seller_id FROM locations JOIN sellers ON sellers.id = locations.seller_id WHERE owner_user_id = $1', [owner],
  );
  async function createOffer(title: string, price: string, status: 'active' | 'inactive') {
    const { rows: [{ id }] } = await pool.query(`
      INSERT INTO offers (seller_id, location_id, title, title_search, card_id, price_amount, price_currency,
        price_unit_code, pack_amount, pack_unit, status, last_confirmed_at)
      VALUES ($1, $2, $3, $4, $5, $6, 'KZT', 'package', '400', 'g', $7, now()) RETURNING id
    `, [sellerId, locationId, title, offerTitleSearchText(title), randomUUID(), price, status]);
    return id as string;
  }
  const priceId = await createOffer('Пельмени', '1400', 'active');
  const returnId = await createOffer('Сыр', '2900', 'inactive');
  const offId = await createOffer('Сметана', '1200', 'active');
  const review = await applySellerTextInput(owner,
    'Картофель 250 за кг. Пельмени 1500 за упаковку 400 г. Сыр 3000 за упаковку 400 г. Сметана нет.',
    { database, env: { SELLER_TEXT_INPUT: 'fake' }, locationId });
  expect(review.drafts).toHaveLength(1);
  const drafts = review.drafts.map(({ id }) => id);
  const held = review.held.map((line) => ({
    index: line.index, shown: line.candidates.map(({ offerId, revision }) => ({ offerId, revision })),
    offerId: line.returnPreselect ?? line.pricePreselect!, price: line.linePrice,
    action: line.returnPreselect ? 'activate_offer' as const : 'update_offer' as const,
  }));
  expect(held.map(({ offerId }) => offerId)).toEqual([priceId, returnId]);
  const availability = review.availability.map((statement) => ({
    index: statement.index, shown: statement.candidates.map(({ offerId, revision }) => ({ offerId, revision })),
    selected: [offId],
  }));
  expect(availability).toHaveLength(1);
  const body = { drafts, held, availability };
  return {
    owner, database, pool, body, review, sellerId, priceId, returnId, offId,
    propose: (selection = body) => proposeTextUnified(owner, review.inputId, selection, { database }),
    read: () => getSellerTextSubmission(owner, review.inputId, { database }),
    offers: async () => (await pool.query('SELECT id, price_amount, status, revision FROM offers WHERE seller_id = $1 ORDER BY id', [sellerId])).rows,
    count: async () => (await pool.query('SELECT count(*)::int AS n FROM seller_change_sets WHERE seller_id = $1', [sellerId])).rows[0].n,
  };
}

it('proposes a mixed selection once and atomically applies all four actions', async () => {
  const f = await fixture();
  const before = await f.offers();
  const [first, retry] = await Promise.all([f.propose(), f.propose({ ...f.body, held: [...f.body.held].reverse() })]);
  expect(first.changeSet.items.map(({ action }) => action).sort()).toEqual(['activate_offer', 'create_offer', 'deactivate_offer', 'update_offer']);
  expect(retry.changeSet.id).toBe(first.changeSet.id);
  expect(await f.count()).toBe(1);
  expect(await f.offers()).toEqual(before);
  const pending = await f.read();
  expect(pending?.held.map((line) => line.priceProposal?.state)).toEqual(['pending', 'pending']);
  expect(pending?.availability[0]?.candidates[0]?.status).toBe('pending');
  expect(pending?.pendingDraftProposals).toEqual([{ draftId: f.body.drafts[0], changeSetId: first.changeSet.id }]);

  await confirmSellerChangeSet(f.owner, first.changeSet.id, { database: f.database });
  const after = await f.offers();
  expect(after).toHaveLength(4);
  expect(after).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: f.priceId, price_amount: '1500', status: 'active' }),
    expect.objectContaining({ id: f.returnId, price_amount: '3000', status: 'active' }),
    expect.objectContaining({ id: f.offId, price_amount: '1200', status: 'inactive' }),
  ]));
  const confirmed = await f.read();
  expect(confirmed).toMatchObject({ publishedDrafts: 1, drafts: [] });
  expect(confirmed?.held.map((line) => line.priceProposal?.state)).toEqual(['applied', 'applied']);
  expect(confirmed?.availability[0]?.candidates[0]?.status).toBe('off_here');
  expect((await f.propose()).changeSet).toMatchObject({ id: first.changeSet.id, status: 'confirmed' });
  expect(await f.count()).toBe(1);
  expect(await f.offers()).toEqual(after);
});

it('rejects a target selected in both management sections before creating a proposal', async () => {
  const f = await fixture();
  const before = await f.offers();
  const availability = f.body.availability.map((statement) => ({ ...statement, selected: [f.priceId] }));
  await expect(f.propose({ ...f.body, availability })).rejects.toMatchObject({
    code: 'TEXT_UNIFIED_CONFLICT', changed: { held: [0], availability: [0] },
  });
  expect(await f.count()).toBe(0);
  expect(await f.offers()).toEqual(before);
});

it('identifies stale price rows at proposal and requires an explicit choice on reload', async () => {
  const f = await fixture();
  await f.pool.query('UPDATE offers SET revision = revision + 1 WHERE id = $1', [f.priceId]);
  await expect(f.propose()).rejects.toMatchObject({ code: 'TEXT_PRICE_CHANGED', changed: [0] });
  expect(await f.count()).toBe(0);
  const review = await f.read();
  expect(review?.held[0]?.pricePreselect).toBeNull();
  expect(review?.held[1]?.returnPreselect).toBe(f.returnId);
});

it.each(['draft', 'offer'] as const)('rolls back mixed confirmation when a %s changed', async (changed) => {
  const f = await fixture();
  const { changeSet } = await f.propose();
  if (changed === 'draft') {
    const draft = f.review.drafts[0]!;
    await saveOfferDraft(f.owner, draft.id, { ...draft.payload, price: '300' }, {
      database: f.database, now: new Date(Date.parse(draft.updatedAt) + 1000),
    });
  } else {
    await f.pool.query('UPDATE offers SET revision = revision + 1 WHERE id = $1', [f.offId]);
  }
  const before = await f.offers();
  await expect(confirmSellerChangeSet(f.owner, changeSet.id, { database: f.database })).rejects.toMatchObject({ code: 'OFFER_CHANGED' });
  expect(await f.offers()).toEqual(before);
  const review = await f.read();
  expect(review).toMatchObject({ publishedDrafts: 0, pendingDraftProposals: [], pendingChangeSetIds: [], pricePendingChangeSetIds: [] });
  expect(review?.drafts).toHaveLength(1);
  expect(review?.availability[0]?.candidates[0]?.selectable).toBe(true);
});

it('purges an expired pending mixed proposal and its items', async () => {
  const f = await fixture();
  const { changeSet } = await f.propose();
  await f.pool.query(`UPDATE seller_text_submissions SET created_at = now() - interval '2 days',
    expires_at = now() - interval '1 day' WHERE request_id = $1`, [f.review.inputId]);
  await purgeExpiredSubmissions(f.database, new Date());
  expect(await f.count()).toBe(0);
  expect(await f.read()).toBeNull();
  await expect(confirmSellerChangeSet(f.owner, changeSet.id, { database: f.database })).rejects.toMatchObject({ code: 'CHANGE_SET_NOT_FOUND' });
});
