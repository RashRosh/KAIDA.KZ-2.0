import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GET } from '../../src/app/api/seller/feedback-summary/route';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { connectTestDatabase } from './database';

// P2-18 (docs/slices/seller-feedback-summary): GET /api/seller/feedback-summary against real PostgreSQL 18.
// Proves strict origin='organic' filtering, 7-day cutoff, per-point separation, seller isolation, 401 for guests,
// and zero buyer PII in the JSON response.

const users = { a: randomUUID(), b: randomUUID(), noSeller: randomUUID() };
const tokens = { a: randomUUID(), b: randomUUID(), noSeller: randomUUID() };
const phones = { a: '+77000994101', b: '+77000994102', noSeller: '+77000994103' };

const sellers = { a: randomUUID(), b: randomUUID() };
const locs = { a1: randomUUID(), a2: randomUUID(), b1: randomUUID() };
const offers = { a1: randomUUID(), a2: randomUUID(), b1: randomUUID() };
const cards = { a1: randomUUID(), a2: randomUUID(), b1: randomUUID() };

const oldEnv = { url: process.env.DATABASE_URL, origin: process.env.BUYER_ACTION_EVENTS_ORIGIN };
let connection: Awaited<ReturnType<typeof connectTestDatabase>>;

function callApi(as?: keyof typeof tokens) {
  const headers: Record<string, string> = {};
  if (as) headers.cookie = `${SESSION_COOKIE_NAME}=${tokens[as]}`;
  return GET(new NextRequest('http://localhost/api/seller/feedback-summary', { method: 'GET', headers }));
}

async function insertAction(params: {
  offerId: string;
  locationId: string;
  sellerId: string;
  action: 'route' | 'contact';
  channel?: 'phone' | 'whatsapp' | 'telegram' | null;
  origin: 'organic' | 'dev' | 'test' | 'synthetic';
  hoursAgo: number;
}) {
  const occurredAt = new Date(Date.now() - params.hoursAgo * 3_600_000);
  occurredAt.setUTCMinutes(0, 0, 0);
  await connection.pool.query(
    `INSERT INTO buyer_action_events (id, occurred_at, offer_id, location_id, seller_id, action, channel, surface, origin)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'offer',$8)`,
    [randomUUID(), occurredAt, params.offerId, params.locationId, params.sellerId, params.action, params.channel ?? null, params.origin],
  );
}

async function insertOutcome(params: {
  offerId: string;
  cardId: string;
  locationId: string;
  sellerId: string;
  outcome: 'matched' | 'problem';
  isVerified: boolean;
  hoursAgo: number;
}) {
  const createdAt = new Date(Date.now() - params.hoursAgo * 3_600_000);
  const hash = randomUUID().replaceAll('-', '').padEnd(64, 'a');
  const cardVersion = 'b'.repeat(64);
  await connection.pool.query(
    `INSERT INTO visit_outcomes (id, offer_id, card_id, location_id, seller_id, card_version, outcome, reason, reporter_user_id, visitor_key_hash, is_verified, has_visit_signal, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false,$12)`,
    [
      randomUUID(),
      params.offerId,
      params.cardId,
      params.locationId,
      params.sellerId,
      cardVersion,
      params.outcome,
      params.outcome === 'problem' ? 'price_mismatch' : null,
      params.isVerified ? users.noSeller : null,
      hash,
      params.isVerified,
      createdAt,
    ],
  );
}

beforeAll(async () => {
  connection = await connectTestDatabase();
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const now = new Date();
  for (const who of ['a', 'b', 'noSeller'] as const) {
    await connection.pool.query('INSERT INTO users(id,phone_e164,created_at) VALUES($1,$2,$3)', [users[who], phones[who], now]);
    await connection.pool.query(
      'INSERT INTO auth_sessions(id,user_id,token_digest,created_at,expires_at) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(), users[who], digestSessionToken(tokens[who]), now, new Date(now.getTime() + 3_600_000)],
    );
  }
  await connection.pool.query('INSERT INTO sellers (id,display_name,contact_phone_e164,owner_user_id) VALUES ($1,$2,$3,$4)', [sellers.a, 'Feedback Seller A', '+77015554101', users.a]);
  await connection.pool.query('INSERT INTO sellers (id,display_name,contact_phone_e164,owner_user_id) VALUES ($1,$2,$3,$4)', [sellers.b, 'Feedback Seller B', '+77015554102', users.b]);
  await connection.pool.query("INSERT INTO locations (id,seller_id,name,address_text,type,latitude,longitude) VALUES ($1,$2,'Точка А1','Адрес А1','shop',43.25,76.95)", [locs.a1, sellers.a]);
  await connection.pool.query("INSERT INTO locations (id,seller_id,name,address_text,type,latitude,longitude) VALUES ($1,$2,'Точка А2','Адрес А2','market',43.26,76.96)", [locs.a2, sellers.a]);
  await connection.pool.query("INSERT INTO locations (id,seller_id,name,address_text,type,latitude,longitude) VALUES ($1,$2,'Точка Б1','Адрес Б1','shop',43.27,76.97)", [locs.b1, sellers.b]);

  const productId = (await connection.pool.query<{ id: string }>('SELECT id FROM products LIMIT 1')).rows[0]!.id;
  for (const [offerId, cardId, sellerId, locationId] of [
    [offers.a1, cards.a1, sellers.a, locs.a1],
    [offers.a2, cards.a2, sellers.a, locs.a2],
    [offers.b1, cards.b1, sellers.b, locs.b1],
  ] as const) {
    await connection.pool.query(
      `INSERT INTO offers (id,product_id,seller_id,location_id,price_amount,price_currency,price_unit_code,status,last_confirmed_at,created_at,updated_at,title,title_search,card_id)
       VALUES ($1,$2,$3,$4,'1000','KZT','kg','active',now(),now(),now(),'Feedback offer','feedback offer',$5)`,
      [offerId, productId, sellerId, locationId, cardId],
    );
  }
});

afterEach(async () => {
  await connection.pool.query('DELETE FROM buyer_action_events WHERE seller_id = ANY($1::uuid[])', [Object.values(sellers)]);
  await connection.pool.query('DELETE FROM visit_outcomes WHERE seller_id = ANY($1::uuid[])', [Object.values(sellers)]);
});

afterAll(async () => {
  process.env.DATABASE_URL = oldEnv.url;
  if (oldEnv.origin === undefined) delete process.env.BUYER_ACTION_EVENTS_ORIGIN;
  else process.env.BUYER_ACTION_EVENTS_ORIGIN = oldEnv.origin;
  await connection.pool.query('DELETE FROM buyer_action_events WHERE seller_id = ANY($1::uuid[])', [Object.values(sellers)]);
  await connection.pool.query('DELETE FROM visit_outcomes WHERE seller_id = ANY($1::uuid[])', [Object.values(sellers)]);
  await connection.pool.query('DELETE FROM offers WHERE seller_id = ANY($1::uuid[])', [Object.values(sellers)]);
  await connection.pool.query('DELETE FROM locations WHERE seller_id = ANY($1::uuid[])', [Object.values(sellers)]);
  await connection.pool.query('DELETE FROM sellers WHERE id = ANY($1::uuid[])', [Object.values(sellers)]);
  await connection.pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [Object.values(users)]);
  await connection.pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [Object.values(users)]);
  await connection.pool.end();
});

describe('GET /api/seller/feedback-summary', () => {
  it('returns 401 for unauthenticated requests with Cache-Control: no-store', async () => {
    const res = await callApi();
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('returns empty points for a signed-in user without a seller profile', async () => {
    process.env.BUYER_ACTION_EVENTS_ORIGIN = 'organic';
    const res = await callApi('noSeller');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.summary).toMatchObject({
      periodDays: 7,
      trackingActive: true,
      points: [],
    });
  });

  it('counts only organic events within 7 days per point, isolates sellers, and leaks no buyer PII', async () => {
    process.env.BUYER_ACTION_EVENTS_ORIGIN = 'organic';

    // Seller A, point A1: organic within 7d
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'route', origin: 'organic', hoursAgo: 2 });
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'route', origin: 'organic', hoursAgo: 48 });
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'contact', channel: 'phone', origin: 'organic', hoursAgo: 5 });
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'contact', channel: 'whatsapp', origin: 'organic', hoursAgo: 10 });
    // Non-organic & stale events for A1 must be excluded
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'route', origin: 'dev', hoursAgo: 1 });
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'route', origin: 'test', hoursAgo: 1 });
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'route', origin: 'synthetic', hoursAgo: 1 });
    await insertAction({ offerId: offers.a1, locationId: locs.a1, sellerId: sellers.a, action: 'route', origin: 'organic', hoursAgo: 24 * 8 });

    // Seller A, point A2: telegram + matched
    await insertAction({ offerId: offers.a2, locationId: locs.a2, sellerId: sellers.a, action: 'contact', channel: 'telegram', origin: 'organic', hoursAgo: 3 });

    // Visit outcomes for Seller A (both verified and guest included; stale excluded)
    await insertOutcome({ offerId: offers.a1, cardId: cards.a1, locationId: locs.a1, sellerId: sellers.a, outcome: 'matched', isVerified: true, hoursAgo: 4 });
    await insertOutcome({ offerId: offers.a1, cardId: cards.a1, locationId: locs.a1, sellerId: sellers.a, outcome: 'matched', isVerified: false, hoursAgo: 6 });
    await insertOutcome({ offerId: offers.a1, cardId: cards.a1, locationId: locs.a1, sellerId: sellers.a, outcome: 'problem', isVerified: false, hoursAgo: 8 });
    await insertOutcome({ offerId: offers.a1, cardId: cards.a1, locationId: locs.a1, sellerId: sellers.a, outcome: 'matched', isVerified: true, hoursAgo: 24 * 9 });

    // Seller B events must never appear in Seller A summary
    await insertAction({ offerId: offers.b1, locationId: locs.b1, sellerId: sellers.b, action: 'route', origin: 'organic', hoursAgo: 1 });
    await insertOutcome({ offerId: offers.b1, cardId: cards.b1, locationId: locs.b1, sellerId: sellers.b, outcome: 'problem', isVerified: true, hoursAgo: 1 });

    const resA = await callApi('a');
    expect(resA.status).toBe(200);
    const bodyA = await resA.json();
    expect(bodyA.summary.trackingActive).toBe(true);
    expect(bodyA.summary.periodDays).toBe(7);
    expect(bodyA.summary.points).toHaveLength(2);

    const byId = new Map(bodyA.summary.points.map((p: { locationId: string }) => [p.locationId, p]));
    expect(byId.get(locs.a1)).toEqual({
      locationId: locs.a1,
      locationName: 'Точка А1',
      routes: 2,
      contacts: { total: 2, phone: 1, whatsapp: 1, telegram: 0 },
      matched: 2,
      problems: 1,
    });
    expect(byId.get(locs.a2)).toEqual({
      locationId: locs.a2,
      locationName: 'Точка А2',
      routes: 0,
      contacts: { total: 1, phone: 0, whatsapp: 0, telegram: 1 },
      matched: 0,
      problems: 0,
    });
    expect(byId.has(locs.b1)).toBe(false);

    // Ensure no buyer PII or internal moderation fields leak
    const raw = JSON.stringify(bodyA);
    expect(raw).not.toContain('visitorKeyHash');
    expect(raw).not.toContain('reporterUserId');
    expect(raw).not.toContain('reportId');
    expect(raw).not.toContain('price_mismatch');

    // Seller B only sees their own point
    const resB = await callApi('b');
    expect(resB.status).toBe(200);
    const bodyB = await resB.json();
    expect(bodyB.summary.points).toEqual([
      {
        locationId: locs.b1,
        locationName: 'Точка Б1',
        routes: 1,
        contacts: { total: 0, phone: 0, whatsapp: 0, telegram: 0 },
        matched: 0,
        problems: 1,
      },
    ]);
  });

  it('reports trackingActive: false when BUYER_ACTION_EVENTS_ORIGIN is not organic', async () => {
    process.env.BUYER_ACTION_EVENTS_ORIGIN = 'dev';
    const res = await callApi('a');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary.trackingActive).toBe(false);
  });
});
