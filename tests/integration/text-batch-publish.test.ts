import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as postDraftPublish } from '../../src/app/api/seller/text-input/[inputId]/drafts/publish/route';
import { POST as postConfirm } from '../../src/app/api/seller/change-sets/[id]/confirm/route';
import type { Database } from '../../src/db/client';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { deleteOfferDraft, listOfferDrafts, saveOfferDraft } from '../../src/modules/offers/drafts/offer-drafts';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { applySellerTextInput, getSellerTextSubmission, proposeTextDraftsPublish } from '../../src/modules/seller-text-input/application/apply-seller-text-input';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase, testDatabaseUrl } from './database';

const text = 'Томаты 800 кг; Огурцы 600 кг; Укроп 300 шт; Картофель 250 кг';
let database: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
const owners: string[] = [];
const seller = 'SELECT id FROM sellers WHERE owner_user_id = $1';
const originalDatabaseUrl = process.env.DATABASE_URL;

beforeAll(async () => {
  ({ db: database, pool } = await connectTestDatabase());
  process.env.DATABASE_URL = testDatabaseUrl();
});

afterAll(async () => {
  if (!pool) return;
  try {
    for (const owner of owners) {
      await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${seller}))`, [owner]);
      for (const table of ['seller_change_sets', 'offers', 'offer_drafts', 'locations']) {
        await pool.query(`DELETE FROM ${table} WHERE seller_id IN (${seller})`, [owner]);
      }
      await pool.query('DELETE FROM sellers WHERE owner_user_id = $1', [owner]);
      await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [owner]);
      await pool.query('DELETE FROM users WHERE id = $1', [owner]);
    }
  } finally {
    await pool.end();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  }
});

async function submit(source = text) {
  const owner = randomUUID();
  owners.push(owner);
  const phone = `+7709${String(7_824_500 + owners.length).padStart(7, '0')}`;
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, now())', [owner, phone]);
  const token = randomUUID();
  await pool.query('INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1, $2, $3, now(), now() + interval \'1 day\')',
    [randomUUID(), owner, digestSessionToken(token)]);
  await setupSeller(owner, { seller: { displayName: 'Batch seller' }, location: { name: 'Market', type: 'shop', addressText: 'Almaty' } }, { database });
  const review = await applySellerTextInput(owner, source, { database, env: { SELLER_TEXT_INPUT: 'fake' } });
  const draftIds = review.drafts.map((draft) => draft.id);
  return { owner, token, review, draftIds,
    propose: (selection: string[]) => proposeTextDraftsPublish(owner, review.inputId, { draftIds: selection }, { database }) };
}

async function activeOffers(owner: string) {
  return (await pool.query(`SELECT id FROM offers WHERE seller_id IN (${seller}) AND status = 'active'`, [owner])).rows;
}

function publishRequest(inputId: string, draftIds: string[], token?: string) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (token) headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
  const request = new NextRequest(`http://localhost/api/seller/text-input/${inputId}/drafts/publish`, {
    method: 'POST', headers, body: JSON.stringify({ draftIds }),
  });
  return postDraftPublish(request, { params: Promise.resolve({ inputId }) });
}

function confirmRequest(id: string, token: string) {
  const request = new NextRequest(`http://localhost/api/seller/change-sets/${id}/confirm`, {
    method: 'POST', headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
  });
  return postConfirm(request, { params: Promise.resolve({ id }) });
}

describe('batch publication from text review', () => {
  it('proposes once even concurrently and publishes only the three selected drafts', async () => {
    const { owner, review, draftIds, propose } = await submit();
    expect(draftIds).toHaveLength(4);
    const selection = draftIds.slice(0, 3);
    const [first, repeated] = await Promise.all([propose(selection), propose([...selection].reverse())]);
    expect(repeated.id).toBe(first.id);
    expect(first.items).toHaveLength(3);
    expect(new Set(first.items.map((item) => item.cardId)).size).toBe(3);
    expect(await activeOffers(owner)).toHaveLength(0);

    const confirmed = await confirmSellerChangeSet(owner, first.id, { database });
    expect(confirmed.items.every((item) => item.resultOffer?.status === 'active')).toBe(true);
    expect(await activeOffers(owner)).toHaveLength(3);
    expect((await listOfferDrafts(owner, { database })).map((draft) => draft.id)).toEqual([draftIds[3]]);
    expect(await getSellerTextSubmission(owner, review.inputId, { database })).toMatchObject({ publishedDrafts: 3, deletedDrafts: 0 });
    const { rows: [row] } = await pool.query(`SELECT result FROM seller_text_submissions WHERE seller_id IN (${seller})`, [owner]);
    expect(row.result.publishedDraftIds).toEqual(expect.arrayContaining(selection));
    expect(row.result.draftPublishProposals).toHaveLength(1);
  });

  it('rejects incomplete drafts and unresolved prices through the API', async () => {
    const { token, owner, review } = await submit('Укроп 200 шт; Огурцы 600; Картофель 250 кг; Картофель 300 кг');
    const unpriced = review.priceChoices[0]!.draftId;
    const incomplete = review.drafts.find((draft) => draft.payload.title === 'Огурцы')!.id;
    const ready = review.drafts.find((draft) => draft.payload.title === 'Укроп')!.id;
    for (const draftId of [unpriced, incomplete]) {
      const response = await publishRequest(review.inputId, [ready, draftId], token);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ error: { code: 'DRAFT_PUBLISH_INVALID' } });
    }
    expect(await activeOffers(owner)).toHaveLength(0);
  });

  it('authenticates and validates the request and hides foreign submissions', async () => {
    const { token, review, draftIds } = await submit();
    const foreign = await submit();
    expect((await publishRequest(review.inputId, draftIds)).status).toBe(401);
    expect((await publishRequest('bad-id', draftIds, token)).status).toBe(400);
    expect((await publishRequest(review.inputId, [], token)).status).toBe(400);
    expect((await publishRequest(review.inputId, draftIds, foreign.token)).status).toBe(404);
    const response = await publishRequest(review.inputId, [draftIds[0]!], token);
    expect(response.status).toBe(201);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await response.json()).changeSet.items).toHaveLength(1);
  });

  it.each(['edited', 'deleted'] as const)('rolls back the entire batch if one draft was %s', async (operation) => {
    const { owner, token, review, draftIds, propose } = await submit();
    const proposal = await propose(draftIds.slice(0, 3));
    const draft = review.drafts[1]!;
    if (operation === 'edited') {
      await saveOfferDraft(owner, draft.id, { ...draft.payload, price: '123' }, { database, now: new Date(Date.parse(draft.updatedAt) + 1_000) });
    } else {
      await deleteOfferDraft(owner, draft.id, { database });
    }
    const before = await listOfferDrafts(owner, { database });
    const response = await confirmRequest(proposal.id, token);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'OFFER_CHANGED' } });
    expect(await listOfferDrafts(owner, { database })).toEqual(before);
    expect(await activeOffers(owner)).toHaveLength(0);
    expect(await getSellerTextSubmission(owner, review.inputId, { database })).toMatchObject({ publishedDrafts: 0 });
  });

  it('publishes an overlapping draft once when two proposals are confirmed concurrently', async () => {
    const { owner, draftIds, propose } = await submit();
    const first = await propose(draftIds.slice(0, 2));
    const second = await propose(draftIds.slice(1, 3));
    const results = await Promise.allSettled([first, second].map(({ id }) => confirmSellerChangeSet(owner, id, { database })));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'OFFER_CHANGED' } });
    expect(await activeOffers(owner)).toHaveLength(2);
    expect(await listOfferDrafts(owner, { database })).toHaveLength(2);
  });

  it.each(['individual', 'batch'] as const)('protects against publishing one draft twice when %s confirms first', async (first) => {
    const { owner, review, draftIds, propose } = await submit();
    const { payload, id: draftId } = review.drafts[0]!;
    const individual = await createCardChangeSet(owner, cardCreateBodySchema.parse({
      draftId, title: payload.title, productId: payload.productId, price: payload.price, unit: payload.unit,
      pack: payload.pack, sellerComment: payload.sellerComment, photoIds: payload.photoIds,
      points: payload.points.map(({ locationId }) => ({ locationId })),
    }), { database });
    const batch = await propose(draftIds.slice(0, 2));
    const [winner, stale] = first === 'individual' ? [individual, batch] : [batch, individual];
    await confirmSellerChangeSet(owner, winner.id, { database });
    await expect(confirmSellerChangeSet(owner, stale.id, { database })).rejects.toMatchObject({
      code: first === 'individual' ? 'OFFER_CHANGED' : 'CHANGE_SET_NOT_FOUND',
    });
    expect(await activeOffers(owner)).toHaveLength(winner.items.length);
  });

  it('cannot confirm a pending batch after the submission and its snapshots expire', async () => {
    const { owner, review, draftIds, propose } = await submit();
    const proposal = await propose(draftIds);
    await pool.query(`UPDATE seller_text_submissions SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
      WHERE request_id = $1 AND seller_id IN (${seller.replace('$1', '$2')})`, [review.inputId, owner]);
    await expect(confirmSellerChangeSet(owner, proposal.id, { database })).rejects.toMatchObject({ code: 'OFFER_CHANGED' });
    await submit(); // A normal submission purges expired records and their pending batch proposals.
    await expect(confirmSellerChangeSet(owner, proposal.id, { database })).rejects.toMatchObject({ code: 'CHANGE_SET_NOT_FOUND' });
    expect(await activeOffers(owner)).toHaveLength(0);
    expect(await listOfferDrafts(owner, { database })).toHaveLength(4);
  });
});
