import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from '../../src/app/api/discovery/for-you/route';
import { DELETE as DELETE_INTEREST } from '../../src/app/api/interests/[productId]/route';
import { forYouResponseSchema } from '../../src/modules/discovery/contracts/for-you.contract';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { connectTestDatabase } from './database';

let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
let originalDatabaseUrl: string | undefined;

const userA = '50000000-0000-4000-8000-000000001401';
const userB = '50000000-0000-4000-8000-000000001402';
const sellerOwner = '50000000-0000-4000-8000-000000001403';
const sellerId = '20000000-0000-4000-8000-000000001401';
const locationNear = '30000000-0000-4000-8000-000000001401';
const locationFar = '30000000-0000-4000-8000-000000001402';
const locationNoGeo = '30000000-0000-4000-8000-000000001403';

const productA = '10000000-0000-4000-8000-000000001401';
const productB = '10000000-0000-4000-8000-000000001402';
const productC = '10000000-0000-4000-8000-000000001403';

const offerA1Near = '40000000-0000-4000-8000-000000001401';
const offerA2Far = '40000000-0000-4000-8000-000000001402';
const offerAInactive = '40000000-0000-4000-8000-000000001403';
const offerAExpired = '40000000-0000-4000-8000-000000001404';
const offerARemoved = '40000000-0000-4000-8000-000000001405';
const offerFreeTitle = '40000000-0000-4000-8000-000000001406';
const offerBNoGeo = '40000000-0000-4000-8000-000000001407';
const offerC = '40000000-0000-4000-8000-000000001408';

const cardA1 = '70000000-0000-4000-8000-000000001401';
const cardA2 = '70000000-0000-4000-8000-000000001402';
const cardAInactive = '70000000-0000-4000-8000-000000001403';
const cardAExpired = '70000000-0000-4000-8000-000000001404';
const cardARemoved = '70000000-0000-4000-8000-000000001405';
const cardFreeTitle = '70000000-0000-4000-8000-000000001406';
const cardB = '70000000-0000-4000-8000-000000001407';
const cardC = '70000000-0000-4000-8000-000000001408';

const favId = '80000000-0000-4000-8000-000000001401';
const tokenA = 's14-for-you-token-a';
const tokenB = 's14-for-you-token-b';

function makeRequest(path: string, method: 'GET' | 'POST' | 'DELETE', token?: string, body?: string) {
  const headers = new Headers();
  if (token) headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new NextRequest(`http://localhost${path}`, { method, headers, body });
}

async function cleanupFixture() {
  await pool.query('DELETE FROM buyer_offer_favourites WHERE user_id IN ($1,$2)', [userA, userB]);
  await pool.query('DELETE FROM buyer_interests WHERE user_id IN ($1,$2) OR product_id IN ($3,$4,$5)', [userA, userB, productA, productB, productC]);
  await pool.query('DELETE FROM offer_card_removals WHERE seller_id = $1', [sellerId]);
  await pool.query('DELETE FROM offers WHERE seller_id = $1', [sellerId]);
  await pool.query('DELETE FROM locations WHERE seller_id = $1', [sellerId]);
  await pool.query('DELETE FROM sellers WHERE id = $1', [sellerId]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id IN ($1,$2,$3)', [userA, userB, sellerOwner]);
  await pool.query('DELETE FROM users WHERE id IN ($1,$2,$3) OR phone_e164 IN ($4,$5,$6)', [
    userA, userB, sellerOwner, '+77000001401', '+77000001402', '+77000001403',
  ]);
  await pool.query('DELETE FROM product_localized_names WHERE product_id IN ($1,$2,$3)', [productA, productB, productC]);
  await pool.query('DELETE FROM products WHERE id IN ($1,$2,$3)', [productA, productB, productC]);
}

async function seedFixture() {
  await cleanupFixture();
  const now = new Date();
  const expires = new Date(now.getTime() + 86_400_000);

  await pool.query(
    'INSERT INTO products (id, name) VALUES ($1,$2),($3,$4),($5,$6)',
    [productA, 'S14 Баранина', productB, 'S14 Мёд горный', productC, 'S14 Картофель'],
  );
  await pool.query(
    `INSERT INTO product_localized_names (product_id, locale, name)
     VALUES ($1,'kk',$2),($3,'kk',$4),($5,'kk',$6)`,
    [productA, 'S14 Қозы еті', productB, 'S14 Тау балы', productC, 'S14 Картоп'],
  );

  await pool.query(
    'INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,$7),($3,$4,$7),($5,$6,$7)',
    [userA, '+77000001401', userB, '+77000001402', sellerOwner, '+77000001403', now],
  );
  await pool.query(
    'INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1,$2,$3,$4,$5),($6,$7,$8,$4,$5)',
    [
      '60000000-0000-4000-8000-000000001401', userA, digestSessionToken(tokenA), now, expires,
      '60000000-0000-4000-8000-000000001402', userB, digestSessionToken(tokenB),
    ],
  );
  await pool.query('INSERT INTO sellers (id, owner_user_id, display_name) VALUES ($1,$2,$3)', [
    sellerId, sellerOwner, 'S14 Продавец',
  ]);
  await pool.query(
    `INSERT INTO locations (id, seller_id, name, type, address_text, latitude, longitude)
     VALUES ($1,$4,'S14 Точка близко','shop','ул. Абая, 10',43.240000,76.890000),
            ($2,$4,'S14 Точка далеко','shop','ул. Сейфуллина, 200',43.310000,76.960000),
            ($3,$4,'S14 Точка без гео','market','Рынок, ряд 3',NULL,NULL)`,
    [locationNear, locationFar, locationNoGeo, sellerId],
  );

  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const rows: Array<[string, string, string | null, string, string, string, string, string, Date]> = [
    [offerA1Near, cardA1, productA, 'S14 Баранина (рядом)', 's14 баранина рядом', locationNear, '3200', 'active', minutesAgo(30)],
    [offerA2Far, cardA2, productA, 'S14 Баранина (свежая далеко)', 's14 баранина свежая далеко', locationFar, '3100', 'active', minutesAgo(10)],
    [offerAInactive, cardAInactive, productA, 'S14 Баранина выключена', 's14 баранина выключена', locationNear, '3000', 'inactive', minutesAgo(2)],
    [offerAExpired, cardAExpired, productA, 'S14 Баранина просрочена', 's14 баранина просрочена', locationNear, '2900', 'active', minutesAgo(200 * 60)],
    [offerARemoved, cardARemoved, productA, 'S14 Баранина снята', 's14 баранина снята', locationNear, '2800', 'active', minutesAgo(3)],
    [offerFreeTitle, cardFreeTitle, null, 'S14 Баранина свободный текст', 's14 баранина свободный текст', locationNear, '2700', 'active', minutesAgo(1)],
    [offerBNoGeo, cardB, productB, 'S14 Мёд горный свежий', 's14 мёд горный свежий', locationNoGeo, '4500', 'active', minutesAgo(5)],
    [offerC, cardC, productC, 'S14 Картофель чужой', 's14 картофель чужой', locationNear, '350', 'active', minutesAgo(1)],
  ];
  for (const [id, cardId, prodId, title, titleSearch, locId, price, status, confirmedAt] of rows) {
    await pool.query(
      `INSERT INTO offers (id, card_id, product_id, title, title_search, seller_id, location_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'KZT','kg',$9,$10)`,
      [id, cardId, prodId, title, titleSearch, sellerId, locId, price, status, confirmedAt],
    );
  }
  await pool.query(
    `INSERT INTO offer_card_removals (card_id, seller_id, reason, removed_by_user_id)
     VALUES ($1,$2,'other',$3)`,
    [cardARemoved, sellerId, sellerOwner],
  );
}

beforeAll(async () => {
  const connection = await connectTestDatabase();
  pool = connection.pool;
  originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
});

afterAll(async () => {
  await cleanupFixture().catch(() => undefined);
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  await pool.end();
});

describe('B-INTEREST-FEED /api/discovery/for-you on PostgreSQL 18', () => {
  it('returns 401 with Cache-Control: no-store for guests on both GET and POST', async () => {
    await seedFixture();
    const getRes = await GET(makeRequest('/api/discovery/for-you?locale=ru', 'GET'));
    const postRes = await POST(makeRequest(
      '/api/discovery/for-you?locale=ru',
      'POST',
      undefined,
      JSON.stringify({ buyerLocation: { latitude: 43.2389, longitude: 76.8897 } }),
    ));

    expect(getRes.status).toBe(401);
    expect(postRes.status).toBe(401);
    expect(getRes.headers.get('cache-control')).toBe('no-store');
    expect(postRes.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects unsupported query params, userId selector injection, malformed productId, and invalid POST bodies with 400', async () => {
    await seedFixture();
    const badRequests = [
      await GET(makeRequest(`/api/discovery/for-you?userId=${userB}`, 'GET', tokenA)),
      await GET(makeRequest('/api/discovery/for-you?productId=not-a-uuid', 'GET', tokenA)),
      await GET(makeRequest('/api/discovery/for-you?q=test', 'GET', tokenA)),
      await POST(makeRequest('/api/discovery/for-you?lat=43.2', 'POST', tokenA, JSON.stringify({ buyerLocation: { latitude: 43.2389, longitude: 76.8897 } }))),
      await POST(makeRequest('/api/discovery/for-you', 'POST', tokenA, '{bad')),
      await POST(makeRequest('/api/discovery/for-you', 'POST', tokenA, JSON.stringify({ buyerLocation: { latitude: 100, longitude: 76.8897 } }))),
      await POST(makeRequest('/api/discovery/for-you', 'POST', tokenA, JSON.stringify({ buyerLocation: { latitude: 43.2389, longitude: 76.8897 }, userId: userB }))),
    ];
    for (const res of badRequests) {
      expect(res.status).toBe(400);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('filters strictly by explicit buyer_interests + buyerVisibleOffersPredicate, orders by actuality, localizes RU/KK, supports productId, and writes 0 search_events', async () => {
    await seedFixture();
    const eventsBefore = (await pool.query('SELECT count(*)::int AS count FROM search_events')).rows[0].count;

    // 0 interests -> empty feed
    const emptyRes = await GET(makeRequest('/api/discovery/for-you?locale=ru', 'GET', tokenA));
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers.get('cache-control')).toBe('no-store');
    expect(await emptyRes.json()).toEqual({ interests: [], offers: [] });

    // Add explicit interests: User A tracks productA & productB; User B tracks productC
    await pool.query(
      'INSERT INTO buyer_interests (user_id, product_id) VALUES ($1,$2),($1,$3),($4,$5)',
      [userA, productA, productB, userB, productC],
    );

    const ruRes = await GET(makeRequest('/api/discovery/for-you?locale=ru', 'GET', tokenA));
    expect(ruRes.status).toBe(200);
    expect(ruRes.headers.get('cache-control')).toBe('no-store');
    const ruFeed = forYouResponseSchema.parse(await ruRes.json());
    expect(ruFeed.interests).toEqual([
      { product: { id: productA, name: 'S14 Баранина' }, activeOffersCount: 2 },
      { product: { id: productB, name: 'S14 Мёд горный' }, activeOffersCount: 1 },
    ]);
    // Actuality DESC: offerBNoGeo (5m), offerA2Far (10m), offerA1Near (30m). Excludes inactive, expired, removed, free-title, productC.
    expect(ruFeed.offers.map((o) => o.id)).toEqual([offerBNoGeo, offerA2Far, offerA1Near]);
    expect(ruFeed.offers.every((o) => o.distanceMeters === undefined)).toBe(true);

    // KK localization
    const kkRes = await GET(makeRequest('/api/discovery/for-you?locale=kk', 'GET', tokenA));
    expect(kkRes.status).toBe(200);
    const kkFeed = forYouResponseSchema.parse(await kkRes.json());
    expect(kkFeed.interests.map((i) => i.product.name)).toEqual(['S14 Қозы еті', 'S14 Тау балы']);
    expect(kkFeed.offers.find((o) => o.id === offerA1Near)?.product.name).toBe('S14 Қозы еті');

    // Filter by tracked productId keeps all interest counts intact
    const filteredRes = await GET(makeRequest(`/api/discovery/for-you?locale=ru&productId=${productA}`, 'GET', tokenA));
    expect(filteredRes.status).toBe(200);
    const filteredFeed = forYouResponseSchema.parse(await filteredRes.json());
    expect(filteredFeed.interests).toHaveLength(2);
    expect(filteredFeed.offers.map((o) => o.id)).toEqual([offerA2Far, offerA1Near]);

    // Filter by untracked productId returns 0 offers (no leak of User B's tracked product)
    const untrackedRes = await GET(makeRequest(`/api/discovery/for-you?locale=ru&productId=${productC}`, 'GET', tokenA));
    expect(untrackedRes.status).toBe(200);
    const untrackedFeed = forYouResponseSchema.parse(await untrackedRes.json());
    expect(untrackedFeed.offers).toEqual([]);

    // User B isolation
    const userBRes = await GET(makeRequest('/api/discovery/for-you?locale=ru', 'GET', tokenB));
    expect(userBRes.status).toBe(200);
    const userBFeed = forYouResponseSchema.parse(await userBRes.json());
    expect(userBFeed.interests).toEqual([{ product: { id: productC, name: 'S14 Картофель' }, activeOffersCount: 1 }]);
    expect(userBFeed.offers.map((o) => o.id)).toEqual([offerC]);

    // Transient geo POST sorts nearest first, geo-less last, leaks 0 raw coordinates, writes 0 DB state
    const geoRes = await POST(makeRequest(
      '/api/discovery/for-you?locale=ru',
      'POST',
      tokenA,
      JSON.stringify({ buyerLocation: { latitude: 43.238949, longitude: 76.889709 } }),
    ));
    expect(geoRes.status).toBe(200);
    expect(geoRes.headers.get('cache-control')).toBe('no-store');
    const geoBodyText = await geoRes.text();
    expect(geoBodyText).not.toContain('43.2389');
    expect(geoBodyText).not.toContain('76.8897');
    expect(geoBodyText).not.toContain('43.24');
    expect(geoBodyText).not.toContain('43.31');
    const geoFeed = forYouResponseSchema.parse(JSON.parse(geoBodyText));
    expect(geoFeed.offers.map((o) => o.id)).toEqual([offerA1Near, offerA2Far, offerBNoGeo]);
    expect(geoFeed.offers[0].distanceMeters!).toBeLessThan(geoFeed.offers[1].distanceMeters!);
    expect(geoFeed.offers[2].distanceMeters).toBeUndefined();

    // Unfollow updates feed immediately without touching offer favourites
    await pool.query(
      'INSERT INTO buyer_offer_favourites (id, user_id, offer_id, location_id) VALUES ($1,$2,$3,$4)',
      [favId, userA, offerA1Near, locationNear],
    );
    const delRes = await DELETE_INTEREST(
      makeRequest(`/api/interests/${productA}`, 'DELETE', tokenA),
      { params: Promise.resolve({ productId: productA }) },
    );
    expect(delRes.status).toBe(204);

    const afterUnfollow = forYouResponseSchema.parse(
      await (await GET(makeRequest('/api/discovery/for-you?locale=ru', 'GET', tokenA))).json(),
    );
    expect(afterUnfollow.interests).toEqual([{ product: { id: productB, name: 'S14 Мёд горный' }, activeOffersCount: 1 }]);
    expect(afterUnfollow.offers.map((o) => o.id)).toEqual([offerBNoGeo]);
    expect((await pool.query('SELECT count(*)::int AS count FROM buyer_offer_favourites WHERE id = $1', [favId])).rows[0].count).toBe(1);

    // Zero search_events created across all feed reads
    const eventsAfter = (await pool.query('SELECT count(*)::int AS count FROM search_events')).rows[0].count;
    expect(eventsAfter).toBe(eventsBefore);
  });
});
