import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { NextRequest } from 'next/server';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '../../src/db/schema';
import type { Database } from '../../src/db/client';
import { POST as tap } from '../../src/app/api/offers/[id]/action-events/route';
import { GET as route } from '../../src/app/api/offers/[id]/route/route';
import { purgeBuyerActionEvents } from '../../src/modules/buyer-action-events/application/purge-buyer-action-events';
import { recordBuyerActionEvent, unfinishedBuyerActionEventWrites } from '../../src/modules/buyer-action-events/application/record-buyer-action-event';
import { readBuyerActionEventsConfig } from '../../src/modules/buyer-action-events/config';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { connectTestDatabase, testDatabaseUrl } from './database';

// buyer-action-events (docs/slices/buyer-action-events): taps on «Маршрут» and contact buttons — the endpoint, the recorded
// fields, the Seller's own taps, failure behavior and retention, on a real PostgreSQL 18.

const config = { ...readBuyerActionEventsConfig({}), origin: 'test' as const, writeBudgetMs: 250 };
const users = { owner: randomUUID(), stranger: randomUUID() };
const tokens = { owner: randomUUID(), stranger: randomUUID() };
const phones = { owner: '+77000993101', stranger: '+77000993102' };
const sellerId = randomUUID();
const locationId = randomUUID();
const offerId = randomUUID();
const hiddenOfferId = randomUUID();
const old = { url: process.env.DATABASE_URL, origin: process.env.BUYER_ACTION_EVENTS_ORIGIN };
let testUrl = '';

let connection: Awaited<ReturnType<typeof connectTestDatabase>>;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settled = async () => { for (let i = 0; i < 100 && unfinishedBuyerActionEventWrites() > 0; i++) await wait(20); };
const events = async (id = offerId) => (await connection.pool.query('SELECT * FROM buyer_action_events WHERE offer_id = $1 ORDER BY id', [id])).rows;
const clear = () => connection.pool.query('DELETE FROM buyer_action_events WHERE offer_id = ANY($1::uuid[])', [[offerId, hiddenOfferId]]);

function request(id: string, body: unknown, options: { as?: keyof typeof tokens; headers?: Record<string, string>; raw?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'text/plain;charset=UTF-8', 'sec-fetch-site': 'same-origin', origin: 'http://localhost', ...options.headers };
  if (options.as) headers.cookie = `${SESSION_COOKIE_NAME}=${tokens[options.as]}`;
  return tap(new NextRequest(`http://localhost/api/offers/${id}/action-events`, { method: 'POST', headers, body: options.raw ?? JSON.stringify(body) }), { params: Promise.resolve({ id }) });
}

beforeAll(async () => {
  connection = await connectTestDatabase();
  testUrl = testDatabaseUrl();
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.BUYER_ACTION_EVENTS_ORIGIN = 'test';
  const now = new Date();
  for (const who of ['owner', 'stranger'] as const) {
    await connection.pool.query('INSERT INTO users(id,phone_e164,created_at) VALUES($1,$2,$3)', [users[who], phones[who], now]);
    await connection.pool.query('INSERT INTO auth_sessions(id,user_id,token_digest,created_at,expires_at) VALUES($1,$2,$3,$4,$5)', [randomUUID(), users[who], digestSessionToken(tokens[who]), now, new Date(now.getTime() + 3_600_000)]);
  }
  await connection.pool.query('INSERT INTO sellers (id,display_name,contact_phone_e164,owner_user_id) VALUES ($1,$2,$3,$4)', [sellerId, 'Action events seller', '+77015550981', users.owner]);
  await connection.pool.query("INSERT INTO locations (id,seller_id,name,address_text,type,latitude,longitude) VALUES ($1,$2,'Action point','Action address','shop',43.25,76.95)", [locationId, sellerId]);
  const productId = (await connection.pool.query<{ id: string }>('SELECT id FROM products LIMIT 1')).rows[0]!.id;
  for (const [id, status] of [[offerId, 'active'], [hiddenOfferId, 'inactive']] as const) {
    await connection.pool.query(
      `INSERT INTO offers (id,product_id,seller_id,location_id,price_amount,price_currency,price_unit_code,status,last_confirmed_at,created_at,updated_at,title,title_search,card_id)
       VALUES ($1,$2,$3,$4,'1000','KZT','kg',$5,now(),now(),now(),'Action offer','action offer',gen_random_uuid())`,
      [id, productId, sellerId, locationId, status],
    );
  }
});

afterEach(async () => { vi.restoreAllMocks(); await settled(); await clear(); });

afterAll(async () => {
  process.env.DATABASE_URL = old.url;
  if (old.origin === undefined) delete process.env.BUYER_ACTION_EVENTS_ORIGIN; else process.env.BUYER_ACTION_EVENTS_ORIGIN = old.origin;
  await connection.pool.query("DELETE FROM buyer_action_events WHERE offer_id = ANY($1::uuid[]) OR origin = 'synthetic'", [[offerId, hiddenOfferId]]);
  await connection.pool.query('DELETE FROM offers WHERE seller_id = $1', [sellerId]);
  await connection.pool.query('DELETE FROM locations WHERE seller_id = $1', [sellerId]);
  await connection.pool.query('DELETE FROM sellers WHERE id = $1', [sellerId]);
  await connection.pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [Object.values(users)]);
  await connection.pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [Object.values(users)]);
  await connection.pool.end();
});

describe('the endpoint', () => {
  it('a route tap and each contact channel are one event each, with point and seller resolved by the server; 204, no body', async () => {
    const route = await request(offerId, { action: 'route', surface: 'search' });
    expect(route.status).toBe(204);
    expect(await route.text()).toBe('');
    for (const channel of ['phone', 'whatsapp', 'telegram']) expect((await request(offerId, { action: 'contact', channel, surface: 'offer' })).status).toBe(204);
    const rows = await events();
    expect(rows.map((row) => [row.action, row.channel, row.surface])).toEqual(expect.arrayContaining([
      ['route', null, 'search'], ['contact', 'phone', 'offer'], ['contact', 'whatsapp', 'offer'], ['contact', 'telegram', 'offer'],
    ]));
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row).toMatchObject({ offer_id: offerId, location_id: locationId, seller_id: sellerId, origin: 'test' });
      expect(new Date(row.occurred_at).getUTCMinutes()).toBe(0);
      expect(new Date(row.occurred_at).getUTCSeconds()).toBe(0);
    }
  });

  it('keeps no buyer identity: the table has exactly these columns', async () => {
    const columns = await connection.pool.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'buyer_action_events' ORDER BY column_name");
    // seller-rating §3.6 (PO 09.12.2026): the only identity-like column is the optional anonymous visitor key (0036).
    expect(columns.rows.map((column) => column.column_name)).toEqual(['action', 'channel', 'id', 'location_id', 'occurred_at', 'offer_id', 'origin', 'seller_id', 'surface', 'visitor_key_hash']);
  });

  it('a signed-in stranger is recorded; the Seller who owns the Offer is not, and gets the same 204', async () => {
    expect((await request(offerId, { action: 'route', surface: 'offer' }, { as: 'stranger' })).status).toBe(204);
    expect((await request(offerId, { action: 'route', surface: 'offer' }, { as: 'owner' })).status).toBe(204);
    expect((await request(offerId, { action: 'contact', channel: 'phone', surface: 'search' }, { as: 'owner' })).status).toBe(204);
    expect(await events()).toHaveLength(1);
  });

  it('refuses a bad body (400), a cross-site request (403), and an unknown, hidden or malformed Offer (404) without writing', async () => {
    expect((await request(offerId, { action: 'route', surface: 'search', sellerId: randomUUID() })).status).toBe(400);
    expect((await request(offerId, { action: 'contact', surface: 'search' })).status).toBe(400);
    expect((await request(offerId, { action: 'contact', channel: 'email', surface: 'search' })).status).toBe(400);
    expect((await request(offerId, null, { raw: 'not json' })).status).toBe(400);
    expect((await request(offerId, { action: 'route', surface: 'search' }, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await request(offerId, { action: 'route', surface: 'search' }, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await request(hiddenOfferId, { action: 'route', surface: 'search' })).status).toBe(404);
    expect((await request(randomUUID(), { action: 'route', surface: 'search' })).status).toBe(404);
    expect((await request('not-a-uuid', { action: 'route', surface: 'search' })).status).toBe(404);
    expect(await events()).toHaveLength(0);
    expect(await events(hiddenOfferId)).toHaveLength(0);
  });

  it('opening the route address directly (a bookmark, a robot) writes nothing and still redirects', async () => {
    const response = await route(new Request(`http://localhost/api/offers/${offerId}/route`), { params: Promise.resolve({ id: offerId }) });
    expect(response.status).toBe(302);
    expect(await events()).toHaveLength(0);
  });

  it('a failing write is a quiet «failed»: nothing thrown, one log line without details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { transaction: async () => { throw new Error('boom'); } } as unknown as Database;
    expect(await recordBuyerActionEvent(offerId, { action: 'route', surface: 'search' }, { database: broken, config })).toBe('failed');
    expect(log.mock.calls).toEqual([['Buyer action event failed']]);
  });
});

describe('a failing, hanging or blocked write is bounded', () => {
  const route = { action: 'route', surface: 'search' } as const;

  it('a hanging write returns after the budget; the slot is held until it settles', async () => {
    let release!: () => void;
    const hang = new Promise<void>((resolve) => { release = resolve; });
    const hanging = { transaction: () => hang } as unknown as Database;
    const startedAt = Date.now();
    expect(await recordBuyerActionEvent(offerId, route, { database: hanging, config: { ...config, writeBudgetMs: 60 } })).toBe('pending');
    expect(Date.now() - startedAt).toBeLessThan(600);
    expect(unfinishedBuyerActionEventWrites()).toBe(1);
    release();
    await settled();
    expect(unfinishedBuyerActionEventWrites()).toBe(0);
  });

  it('a hanging session lookup is inside the budget too', async () => {
    const startedAt = Date.now();
    let release!: (value: string | null) => void;
    const lookup = new Promise<string | null>((resolve) => { release = resolve; });
    expect(await recordBuyerActionEvent(offerId, route, { database: connection.db, config: { ...config, writeBudgetMs: 60 }, resolveUserId: () => lookup })).toBe('pending');
    expect(Date.now() - startedAt).toBeLessThan(600);
    release(null);
    await settled();
    expect(await events()).toHaveLength(1);
  });

  it('an exhausted pool returns within the budget; the late write lands once a connection is free', async () => {
    const pool = new Pool({ connectionString: testUrl, max: 1 });
    const database = drizzle({ client: pool, schema }) as unknown as Database;
    const held = await pool.connect();
    try {
      const startedAt = Date.now();
      expect(await recordBuyerActionEvent(offerId, route, { database, config: { ...config, writeBudgetMs: 80 } })).toBe('pending');
      expect(Date.now() - startedAt).toBeLessThan(800);
    } finally {
      held.release();
    }
    await settled();
    expect(await events()).toHaveLength(1);
    await pool.end();
  });

  it('a locked table ends in a timeout: no event, no transaction left open, one log line', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const blocker = await connection.pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('LOCK TABLE buyer_action_events IN ACCESS EXCLUSIVE MODE');
      const startedAt = Date.now();
      expect(await recordBuyerActionEvent(offerId, route, { database: connection.db, config: { ...config, writeBudgetMs: 100 } })).toBe('pending');
      expect(Date.now() - startedAt).toBeLessThan(800);
      await settled();
      expect(log).toHaveBeenCalledWith('Buyer action event failed');
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
    expect(await events()).toHaveLength(0);
    const leaked = await connection.pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'");
    expect(leaked.rows[0].n).toBe(0);
  });

  it('past the cap of unfinished writes a tap is skipped, not queued', async () => {
    let release!: () => void;
    const hang = new Promise<void>((resolve) => { release = resolve; });
    const hanging = { transaction: () => hang } as unknown as Database;
    const capped = { ...config, writeBudgetMs: 30, maxPendingWrites: 1 };
    expect(await recordBuyerActionEvent(offerId, route, { database: hanging, config: capped })).toBe('pending');
    expect(await recordBuyerActionEvent(offerId, route, { database: connection.db, config: capped })).toBe('skipped');
    release();
    await settled();
    expect(await events()).toHaveLength(0);
  });
});

describe('the database and retention', () => {
  const insert = (values: { action: string; channel: string | null; surface?: string; origin?: string; daysAgo?: number }) => connection.pool.query(
    `INSERT INTO buyer_action_events (occurred_at, offer_id, location_id, seller_id, action, channel, surface, origin)
     VALUES (now() - ($1 || ' days')::interval, $2, $3, $4, $5, $6, $7, $8)`,
    [String(values.daysAgo ?? 0), offerId, locationId, sellerId, values.action, values.channel, values.surface ?? 'search', values.origin ?? 'synthetic'],
  );

  it('refuses a route with a channel, a contact without a valid one, an unknown surface or origin', async () => {
    await insert({ action: 'route', channel: null });
    await insert({ action: 'contact', channel: 'telegram' });
    await expect(insert({ action: 'route', channel: 'phone' })).rejects.toThrow();
    await expect(insert({ action: 'contact', channel: null })).rejects.toThrow();
    await expect(insert({ action: 'contact', channel: 'email' })).rejects.toThrow();
    await expect(insert({ action: 'share', channel: null })).rejects.toThrow();
    await expect(insert({ action: 'route', channel: null, surface: 'nearby' })).rejects.toThrow();
    await expect(insert({ action: 'route', channel: null, origin: 'production' })).rejects.toThrow();
  });

  it('the purge removes events older than the period and reports it; a dry run changes nothing; repeat is idempotent', async () => {
    await insert({ action: 'route', channel: null, daysAgo: 120 });
    await insert({ action: 'route', channel: null, daysAgo: 95 });
    await insert({ action: 'route', channel: null, daysAgo: 10 });
    const dry = await purgeBuyerActionEvents(connection.db, { retentionDays: 90, dryRun: true });
    expect(dry.deleted).toBeGreaterThanOrEqual(2);
    expect(await events()).toHaveLength(3);
    const real = await purgeBuyerActionEvents(connection.db, { retentionDays: 90, batchSize: 1 });
    expect(real.deleted).toBeGreaterThanOrEqual(2);
    expect(await events()).toHaveLength(1);
    expect(real.oldestRemainingDays).not.toBeNull();
    expect((await purgeBuyerActionEvents(connection.db, { retentionDays: 90 })).deleted).toBe(0);
  });

  it('the writer never produces synthetic', () => {
    expect(readBuyerActionEventsConfig({ BUYER_ACTION_EVENTS_ORIGIN: 'synthetic' }).origin).toBe('dev');
  });
});
