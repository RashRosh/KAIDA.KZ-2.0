import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as listMarketsRequest } from '../../src/app/api/markets/route';
import { POST as createLocationRequest } from '../../src/app/api/seller/locations/route';
import { PUT as updateLocationRequest } from '../../src/app/api/seller/locations/[id]/route';
import type { Database } from '../../src/db/client';
import { findNearbyOffers } from '../../src/modules/discovery/application/find-nearby-offers';
import { getInterestFeed } from '../../src/modules/discovery/application/get-interest-feed';
import { MarketNotFoundError } from '../../src/modules/locations/market/market-errors';
import { getBuyerOffer } from '../../src/modules/search/application/get-buyer-offer';
import { getBuyerPointStorefront } from '../../src/modules/search/application/get-buyer-point-storefront';
import { getBuyerSellerPoints } from '../../src/modules/search/application/get-buyer-seller-points';
import { searchOffers } from '../../src/modules/search/application/search-offers';
import { buildCardPreview } from '../../src/modules/seller-input/application/card-preview';
import { cardPreviewBodySchema } from '../../src/modules/seller-input/contracts/card-preview.contract';
import { getOwnedSeller } from '../../src/modules/sellers/application/get-owned-seller';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase, testDatabaseUrl } from './database';

// B-MARKET-TEXT (docs/slices/market-text): the market directory, the Seller's text place inside a market on the point,
// and its projection onto every buyer surface (D-3 = B: a compact card reads only the market name).

const NOW = new Date('2026-12-20T08:00:00.000Z');
const ZELENYY = '6d6b7400-0041-4000-8000-000000000001';
const TASTAK = '6d6b7400-0041-4000-8000-000000000004';
const OWNER = '50000000-0000-4000-8000-000000004101';
const OWNER_PHONE = '+77000004101';
const BUYER = '50000000-0000-4000-8000-000000004102';
const BUYER_PHONE = '+77000004102';
const TOKEN = 'market-text-owner-4101';
const PRODUCT = randomUUID();
const TITLE = 'Маркеттекст баранина';
const lifecycle = { clock: () => NOW, validityPeriodHours: 168 };

const originalDatabaseUrl = process.env.DATABASE_URL;
let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];

function digest(token: string) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function request(path: string, method: 'GET' | 'POST' | 'PUT', token?: string, body?: unknown) {
  const headers = new Headers();
  if (token) headers.set('cookie', `kaida_session=${token}`);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new NextRequest(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });

async function cleanup() {
  await pool.query('DELETE FROM buyer_interests WHERE user_id=$1 OR product_id=$2', [BUYER, PRODUCT]);
  await pool.query('DELETE FROM offers WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [OWNER]);
  await pool.query('DELETE FROM locations WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [OWNER]);
  await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [OWNER]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id IN ($1,$2)', [OWNER, BUYER]);
  await pool.query('DELETE FROM users WHERE id IN ($1,$2) OR phone_e164 IN ($3,$4)', [OWNER, BUYER, OWNER_PHONE, BUYER_PHONE]);
  await pool.query('DELETE FROM products WHERE id=$1', [PRODUCT]);
  await pool.query("UPDATE markets SET is_active=true WHERE id=$1", [TASTAK]);
}

async function publish(locationId: string, sellerId: string, title = TITLE) {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO offers (id, card_id, product_id, title, title_search, seller_id, location_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'3200','KZT','kg','active',$8)`,
    [id, randomUUID(), PRODUCT, title, title.toLocaleLowerCase('ru'), sellerId, locationId, new Date(NOW.getTime() - 60_000)],
  );
  return id;
}

beforeAll(async () => {
  const guardedUrl = testDatabaseUrl();
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
  process.env.DATABASE_URL = guardedUrl;
  await cleanup();
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,$5),($3,$4,$5)', [OWNER, OWNER_PHONE, BUYER, BUYER_PHONE, NOW]);
  await pool.query('INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)', [
    randomUUID(), OWNER, digest(TOKEN), NOW, new Date('2030-01-01T00:00:00.000Z'),
  ]);
  await pool.query('INSERT INTO products (id, name) VALUES ($1,$2)', [PRODUCT, TITLE]);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

describe('B-MARKET-TEXT on PostgreSQL 18', () => {
  it('GET /api/markets lists the active KAIDA directory in its order, publicly cacheable', async () => {
    const response = await listMarketsRequest();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    const { markets } = await response.json() as { markets: Array<Record<string, unknown>> };
    expect(markets).toHaveLength(15);
    expect(markets[0]).toEqual({ id: ZELENYY, slug: 'zelenyy-bazar', nameRu: 'Зелёный базар', nameKk: 'Көк базар', addressText: 'Алматы, ул. Жибек Жолы, 53' });
    expect(markets.at(-1)).toMatchObject({ slug: 'alatau-1' });

    await pool.query('UPDATE markets SET is_active=false WHERE id=$1', [TASTAK]);
    const inactive = await (await listMarketsRequest()).json() as { markets: Array<{ id: string }> };
    expect(inactive.markets.map((market) => market.id)).not.toContain(TASTAK);
    await pool.query('UPDATE markets SET is_active=true WHERE id=$1', [TASTAK]);
  });

  it('creates, edits and clears the place inside a market through the seller APIs and the first setup', async () => {
    const seller = await setupSeller(OWNER, {
      seller: { displayName: 'Айгуль · Мясо' },
      location: { name: 'Мясо у Айгуль', type: 'market', addressText: 'Алматы, ул. Жибек Жолы, 53', marketId: ZELENYY, marketPavilion: '2', marketRow: '4', marketStall: '15', marketLandmark: 'Вход с ул. Зенкова' },
    }, { database: db });
    expect(seller.locations[0]!.market).toEqual({ marketId: ZELENYY, customName: null, pavilion: '2', row: '4', stall: '15', landmark: 'Вход с ул. Зенкова' });

    const created = await createLocationRequest(request('/api/seller/locations', 'POST', TOKEN, {
      name: 'Сухофрукты', type: 'pavilion', addressText: 'Алматы, Восточный рынок', customMarketName: 'Рынок «Шыгыс»', marketRow: '7',
    }));
    expect(created.status).toBe(201);
    const pavilion = (await created.json() as { location: { id: string; market: unknown } }).location;
    expect(pavilion.market).toEqual({ marketId: null, customName: 'Рынок «Шыгыс»', pavilion: null, row: '7', stall: null, landmark: null });

    // unknown or inactive directory market: 409; malformed id or both choices: 400
    const unknown = await createLocationRequest(request('/api/seller/locations', 'POST', TOKEN, { name: 'X', type: 'market', addressText: 'Y', marketId: randomUUID() }));
    expect(unknown.status).toBe(409);
    expect((await unknown.json() as { error: { code: string } }).error.code).toBe('MARKET_NOT_FOUND');
    await pool.query('UPDATE markets SET is_active=false WHERE id=$1', [TASTAK]);
    expect((await createLocationRequest(request('/api/seller/locations', 'POST', TOKEN, { name: 'X', type: 'market', addressText: 'Y', marketId: TASTAK }))).status).toBe(409);
    await pool.query('UPDATE markets SET is_active=true WHERE id=$1', [TASTAK]);
    expect((await createLocationRequest(request('/api/seller/locations', 'POST', TOKEN, { name: 'X', type: 'market', addressText: 'Y', marketId: 'zelenyy-bazar' }))).status).toBe(400);
    expect((await createLocationRequest(request('/api/seller/locations', 'POST', TOKEN, { name: 'X', type: 'market', addressText: 'Y', marketId: ZELENYY, customMarketName: 'Другой' }))).status).toBe(400);
    expect((await createLocationRequest(request('/api/seller/locations', 'POST', TOKEN, { name: 'X', type: 'market', addressText: 'Y', marketRow: 'а'.repeat(41) }))).status).toBe(400);
    expect(Number((await pool.query("SELECT count(*) FROM locations WHERE name='X'")).rows[0].count)).toBe(0);

    // PUT: the stall changes, omitted fields stay as saved
    const point = seller.locations[0]!;
    const moved = await updateLocationRequest(request(`/api/seller/locations/${point.id}`, 'PUT', TOKEN, {
      name: point.name, type: 'market', addressText: point.addressText, marketStall: '18',
    }), context(point.id));
    expect(moved.status).toBe(200);
    expect((await moved.json() as { location: { market: unknown } }).location.market)
      .toEqual({ marketId: ZELENYY, customName: null, pavilion: '2', row: '4', stall: '18', landmark: 'Вход с ул. Зенкова' });

    // switching a directory market to another market's name drops the directory link
    const renamed = await updateLocationRequest(request(`/api/seller/locations/${pavilion.id}`, 'PUT', TOKEN, {
      name: 'Сухофрукты', type: 'pavilion', addressText: 'Алматы, Восточный рынок', marketId: TASTAK,
    }), context(pavilion.id));
    expect((await renamed.json() as { location: { market: { marketId: string; customName: string | null } } }).location.market)
      .toMatchObject({ marketId: TASTAK, customName: null, row: '7' });

    // a shop keeps no market data at all
    const shop = await updateLocationRequest(request(`/api/seller/locations/${pavilion.id}`, 'PUT', TOKEN, {
      name: 'Сухофрукты', type: 'shop', addressText: 'Алматы, Восточный рынок', marketRow: '9',
    }), context(pavilion.id));
    expect(shop.status).toBe(200);
    expect((await shop.json() as { location: Record<string, unknown> }).location).not.toHaveProperty('market');
    expect((await pool.query('SELECT market_id, market_custom_name, market_pavilion, market_row, market_stall, market_landmark FROM locations WHERE id=$1', [pavilion.id])).rows[0])
      .toEqual({ market_id: null, market_custom_name: null, market_pavilion: null, market_row: null, market_stall: null, market_landmark: null });

    // the owner's cabinet reads the saved fields back
    const owned = await getOwnedSeller(OWNER, { database: db });
    expect(owned!.locations.find((location) => location.id === point.id)!.market).toMatchObject({ stall: '18' });

    // a direct application call with an unknown market throws the typed error
    const { updateOwnedLocation } = await import('../../src/modules/locations/application/update-owned-location');
    await expect(updateOwnedLocation(OWNER, point.id, { name: 'A', type: 'market', addressText: 'B', marketId: randomUUID() }, { database: db }))
      .rejects.toBeInstanceOf(MarketNotFoundError);
  });

  it('shows the market name alone on compact surfaces and the full place on detail surfaces, in RU and KK, and follows a point edit at once', async () => {
    const owned = await getOwnedSeller(OWNER, { database: db });
    const sellerId = owned!.id;
    const marketPoint = owned!.locations.find((location) => location.market?.marketId === ZELENYY)!;
    const shopPoint = owned!.locations.find((location) => location.type === 'shop')!;
    await pool.query('UPDATE locations SET latitude=43.2617, longitude=76.9537 WHERE id IN ($1,$2)', [marketPoint.id, shopPoint.id]);
    const marketOffer = await publish(marketPoint.id, sellerId);
    const shopOffer = await publish(shopPoint.id, sellerId);

    const fullRu = { marketName: 'Зелёный базар', summaryLine: 'Зелёный базар · пав. 2, ряд 4, место 18', landmarkLine: 'Ориентир: Вход с ул. Зенкова' };
    const fullKk = { marketName: 'Көк базар', summaryLine: 'Көк базар · пав. 2, қатар 4, орын 18', landmarkLine: 'Бағдар: Вход с ул. Зенкова' };

    // Search (compact card data: the same projection; the card reads marketName only)
    const ru = await searchOffers(TITLE, db, { ...lifecycle, locale: 'ru' });
    expect(ru.offers.find((offer) => offer.id === marketOffer)!.location.market).toEqual(fullRu);
    expect(ru.offers.find((offer) => offer.id === shopOffer)!.location).not.toHaveProperty('market');
    const kk = await searchOffers(TITLE, db, { ...lifecycle, locale: 'kk' });
    expect(kk.offers.find((offer) => offer.id === marketOffer)!.location.market).toEqual(fullKk);

    // Nearby
    const nearby = await findNearbyOffers({ latitude: 43.2617, longitude: 76.9537 }, db, { ...lifecycle, nearbyRadiusMeters: 5000, locale: 'kk' });
    expect(nearby.offers.find((offer) => offer.id === marketOffer)!.location.market).toEqual(fullKk);
    expect(nearby.offers.find((offer) => offer.id === shopOffer)!.location).not.toHaveProperty('market');

    // For You
    await pool.query('INSERT INTO buyer_interests (user_id, product_id) VALUES ($1,$2)', [BUYER, PRODUCT]);
    const feed = await getInterestFeed(BUYER, db, { ...lifecycle, locale: 'ru' });
    expect(feed.offers.find((offer) => offer.id === marketOffer)!.location.market).toEqual(fullRu);

    // B08, the point storefront and the seller's points
    expect((await getBuyerOffer(marketOffer, { ...lifecycle, database: db, locale: 'ru' }))!.location.market).toEqual(fullRu);
    expect((await getBuyerPointStorefront(marketPoint.id, { ...lifecycle, database: db, locale: 'kk', includeRating: false }))!.location.market).toEqual(fullKk);
    const points = await getBuyerSellerPoints(sellerId, { ...lifecycle, database: db, locale: 'ru', includeRating: false });
    expect(points!.points.find((point) => point.id === marketPoint.id)!.market).toEqual(fullRu);
    expect(points!.points.find((point) => point.id === shopPoint.id)).not.toHaveProperty('market');

    // the Seller's private preview draws the same projection
    const preview = await buildCardPreview(OWNER, cardPreviewBodySchema.parse({
      kind: 'create', title: TITLE, price: '3200', unit: { code: 'kg' }, pack: null, sellerComment: null, photoIds: [],
      points: [{ locationId: marketPoint.id }],
    }), { database: db, clock: () => NOW, locale: 'kk' });
    expect(preview[0]!.offer.location.market).toEqual(fullKk);

    // editing the point (not the Offer) changes every card at once
    await updateLocationRequest(request(`/api/seller/locations/${marketPoint.id}`, 'PUT', TOKEN, {
      name: marketPoint.name, type: 'market', addressText: marketPoint.addressText, marketRow: '5', marketStall: null,
    }), context(marketPoint.id));
    expect((await getBuyerOffer(marketOffer, { ...lifecycle, database: db, locale: 'ru' }))!.location.market)
      .toEqual({ ...fullRu, summaryLine: 'Зелёный базар · пав. 2, ряд 5' });
  });
});
