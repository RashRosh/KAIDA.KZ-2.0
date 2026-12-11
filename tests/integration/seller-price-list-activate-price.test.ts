import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as confirm } from '../../src/app/api/seller/change-sets/[id]/confirm/route';
import { POST as postBatch } from '../../src/app/api/seller/change-sets/batch/route';
import { POST as postSingle } from '../../src/app/api/seller/offers/[id]/change-sets/route';
import type { Database } from '../../src/db/client';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { createOwnedLocation } from '../../src/modules/locations/application/create-owned-location';
import { removeCard } from '../../src/modules/moderation/application/operator-post-check';
import { listOwnedOffers } from '../../src/modules/offers/application/list-owned-offers';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase, testDatabaseUrl } from './database';

let database: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
const originalDatabaseUrl = process.env.DATABASE_URL;
const users: string[] = [];
const ownedSellers = 'SELECT id FROM sellers WHERE owner_user_id = ANY($1::uuid[])';
const price = (amount: string) => ({ amount, unit: { code: 'kg' } });

beforeAll(async () => {
  ({ db: database, pool } = await connectTestDatabase());
  process.env.DATABASE_URL = testDatabaseUrl();
});

afterAll(async () => {
  if (!pool) return;
  try {
    await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${ownedSellers}))`, [users]);
    for (const table of ['offer_card_removals', 'seller_change_sets', 'offers', 'locations']) {
      await pool.query(`DELETE FROM ${table} WHERE seller_id IN (${ownedSellers})`, [users]);
    }
    await pool.query(`DELETE FROM sellers WHERE id IN (${ownedSellers})`, [users]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [users]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
  } finally {
    await pool.end();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  }
});

async function createUser() {
  const id = randomUUID();
  users.push(id);
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, now())', [id, `+7701311420${users.length}`]);
  return id;
}

async function fixture() {
  const owner = await createUser();
  const token = randomUUID();
  await pool.query(
    "INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1, $2, $3, now(), now() + interval '1 day')",
    [randomUUID(), owner, digestSessionToken(token)],
  );
  const seller = await setupSeller(owner, {
    seller: { displayName: 'Price list seller' },
    location: { name: 'Point A', type: 'shop', addressText: 'Almaty' },
  }, { database });
  const readOffers = () => listOwnedOffers(owner, { database });
  function request(path: string, body?: unknown) {
    return new NextRequest(`http://localhost/api/seller/${path}`, {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  return {
    owner, seller, readOffers,
    async publish(title: string, locations = seller.locations, ownPrice?: string) {
      const proposal = await createCardChangeSet(owner, cardCreateBodySchema.parse({
        title, productId: null, price: '1000', unit: { code: 'kg' }, pack: null,
        sellerComment: 'Fresh', photoIds: [], points: locations.map(({ id }) => ({ locationId: id, ownPrice })),
      }), { database });
      await confirmSellerChangeSet(owner, proposal.id, { database });
      return (await readOffers()).filter((offer) => offer.product.name === title);
    },
    single: (offerId: string, body: unknown) => postSingle(request(`offers/${offerId}/change-sets`, body), {
      params: Promise.resolve({ id: offerId }),
    }),
    batch: (items: unknown[]) => postBatch(request('change-sets/batch', { items })),
    confirm: (id: string) => confirm(request(`change-sets/${id}/confirm`), { params: Promise.resolve({ id }) }),
  };
}

async function proposedId(response: Response): Promise<string> {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(201);
  return body.changeSet.id;
}

describe('price list proposals', () => {
  it('reactivates an offer with its new price while keeping another point on the common price', async () => {
    const seller = await fixture();
    const secondPoint = await createOwnedLocation(seller.owner, {
      name: 'Point B', type: 'shop', addressText: 'Almaty B',
    }, { database });
    const [offer, other] = await seller.publish('Multi-point goods', [...seller.seller.locations, secondPoint]);
    const deactivate = await proposedId(await seller.single(offer!.id, { action: 'deactivate_offer' }));
    expect((await seller.confirm(deactivate)).status).toBe(200);

    const activate = await proposedId(await seller.single(offer!.id, { action: 'activate_offer', price: price('1250') }));
    expect(await seller.readOffers()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: offer!.id, status: 'inactive', price: expect.objectContaining({ amount: '1000' }) }),
    ]));
    expect((await seller.confirm(activate)).status).toBe(200);
    expect(await seller.readOffers()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: offer!.id, status: 'active', priceOwn: true, price: expect.objectContaining({ amount: '1250', unitChoice: { code: 'kg' } }) }),
      expect.objectContaining({ id: other!.id, status: 'active', priceOwn: false, price: expect.objectContaining({ amount: '1000' }) }),
    ]));
  });

  it('confirms a mixed batch together and rejects all its rows when one becomes stale', async () => {
    const seller = await fixture();
    const [update] = await seller.publish('Update');
    const [deactivate] = await seller.publish('Deactivate');
    const [activate] = await seller.publish('Activate');
    const hide = await proposedId(await seller.single(activate!.id, { action: 'deactivate_offer' }));
    expect((await seller.confirm(hide)).status).toBe(200);
    const items = [
      { action: 'update_offer', offerId: update!.id, price: price('1600'), sellerComment: 'Fresh' },
      { action: 'deactivate_offer', offerId: deactivate!.id },
      { action: 'activate_offer', offerId: activate!.id, price: price('1800') },
    ];
    const before = await seller.readOffers();
    const batch = await proposedId(await seller.batch(items));
    expect(await seller.readOffers()).toEqual(before);

    const intervening = await proposedId(await seller.single(update!.id, { action: 'update_offer', price: price('1400'), sellerComment: 'Fresh' }));
    expect((await seller.confirm(intervening)).status).toBe(200);
    const afterIntervening = await seller.readOffers();
    expect((await seller.confirm(batch)).status).toBe(409);
    expect(await seller.readOffers()).toEqual(afterIntervening);

    const freshBatch = await proposedId(await seller.batch(items));
    expect((await seller.confirm(freshBatch)).status).toBe(200);
    expect(await seller.readOffers()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: update!.id, status: 'active', price: expect.objectContaining({ amount: '1600' }) }),
      expect.objectContaining({ id: deactivate!.id, status: 'inactive', price: expect.objectContaining({ amount: '1000' }) }),
      expect.objectContaining({ id: activate!.id, status: 'active', priceOwn: false, price: expect.objectContaining({ amount: '1800' }) }),
    ]));
  });

  it('applies an explicit price unit and keeps a single-point price on the card', async () => {
    const seller = await fixture();
    const [offer] = await seller.publish('Single point', seller.seller.locations, '1500');
    expect(offer).toMatchObject({ priceOwn: true, price: { amount: '1500', unitChoice: { code: 'kg' } } });
    const hide = await proposedId(await seller.single(offer!.id, { action: 'deactivate_offer' }));
    expect((await seller.confirm(hide)).status).toBe(200);

    const activate = await proposedId(await seller.single(offer!.id, {
      action: 'activate_offer', price: { amount: '1600', unit: { code: 'piece' } },
    }));
    expect((await seller.confirm(activate)).status).toBe(200);
    expect(await seller.readOffers()).toMatchObject([{
      id: offer!.id, status: 'active', priceOwn: false, price: { amount: '1600', unitChoice: { code: 'piece' } },
    }]);
  });

  it('rejects a batch that attempts to reactivate an operator-removed card', async () => {
    const seller = await fixture();
    const [removed] = await seller.publish('Removed');
    const [allowed] = await seller.publish('Allowed');
    await removeCard(await createUser(), removed!.cardId, { reason: 'other', comment: null }, { database });
    const before = await seller.readOffers();
    const response = await seller.batch([
      { action: 'deactivate_offer', offerId: allowed!.id },
      { action: 'activate_offer', offerId: removed!.id },
    ]);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'CARD_REMOVED_BY_OPERATOR' } });
    expect(await seller.readOffers()).toEqual(before);
  });
});
