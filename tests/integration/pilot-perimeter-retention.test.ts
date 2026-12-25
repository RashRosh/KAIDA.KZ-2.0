import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { connectTestDatabase } from './database';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { loadReportContext } from '../../src/modules/moderation/application/offer-reports';
import { purgeModerationRecords, readModerationRetentionConfig } from '../../src/modules/moderation/application/purge-moderation-records';
import { resetPublicRateLimiter } from '../../src/modules/perimeter/public-rate-limit';
import { GET as searchGetRoute, POST as searchPostRoute } from '../../src/app/api/search/route';
import { POST as actionEventsRoute } from '../../src/app/api/offers/[id]/action-events/route';
import { POST as visitOutcomeRoute } from '../../src/app/api/offers/[id]/visit-outcome/route';

let conn: Awaited<ReturnType<typeof connectTestDatabase>>;

const USERS = [
  'c9030000-0000-4000-8000-000000000001', // seller
  'c9030000-0000-4000-8000-000000000002', // buyer
  'c9030000-0000-4000-8000-000000000003', // operator
] as const;
const [sellerUserId, buyerUserId, operatorUserId] = USERS;
const PHONES = ['+77000995101', '+77000995102', '+77000995103'] as const;
const PHOTOS = [
  'c9030000-0000-4000-8000-000000000011',
  'c9030000-0000-4000-8000-000000000012',
] as const;
const [photoOldId, photoKeepId] = PHOTOS;

const buyerSessionToken = randomUUID();
const NOW = new Date();
const clock = () => NOW;
const deps = () => ({ database: conn.db, clock });
let sellerId: string;
let locationId: string;

const savedEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  BUYER_REPORTS_LOCAL_TESTING: process.env.BUYER_REPORTS_LOCAL_TESTING,
  IDENTITY_OTP_HMAC_SECRET_HEX: process.env.IDENTITY_OTP_HMAC_SECRET_HEX,
  IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX,
  PUBLIC_RATE_LIMIT_MODE: process.env.PUBLIC_RATE_LIMIT_MODE,
  SEARCH_EVENTS_ORIGIN: process.env.SEARCH_EVENTS_ORIGIN,
  BUYER_ACTION_EVENTS_ORIGIN: process.env.BUYER_ACTION_EVENTS_ORIGIN,
};

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

async function clean() {
  const p = conn.pool;
  const sellerQ = 'SELECT id FROM sellers WHERE owner_user_id = $1';
  await p.query(`DELETE FROM search_events WHERE query_normalized LIKE 'пробапериметра%'`);
  await p.query(`DELETE FROM buyer_action_events WHERE seller_id IN (${sellerQ})`, [sellerUserId]);
  await p.query(`DELETE FROM visit_outcomes WHERE seller_id IN (${sellerQ})`, [sellerUserId]);
  await p.query(`DELETE FROM offer_reports WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellerQ}))`, [sellerUserId]);
  await p.query(`DELETE FROM offer_card_removals WHERE seller_id IN (${sellerQ})`, [sellerUserId]);
  await p.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id = i.change_set_id WHERE cs.seller_id IN (${sellerQ}))`, [sellerUserId]);
  await p.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellerQ}))`, [sellerUserId]);
  await p.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellerQ})`, [sellerUserId]);
  await p.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellerQ}))`, [sellerUserId]);
  await p.query(`DELETE FROM offers WHERE seller_id IN (${sellerQ})`, [sellerUserId]);
  await p.query(`DELETE FROM locations WHERE seller_id IN (${sellerQ})`, [sellerUserId]);
  await p.query('DELETE FROM sellers WHERE owner_user_id = $1', [sellerUserId]);
  await p.query('DELETE FROM photos WHERE owner_user_id = $1', [sellerUserId]);
  await p.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [USERS]);
}

async function publishOffer(title: string, photoIds: string[] = []) {
  const set = await createCardChangeSet(sellerUserId, cardCreateBodySchema.parse({
    title,
    productId: null,
    price: '1250',
    unit: { code: 'kg' },
    pack: null,
    sellerComment: 'Свежий товар P3',
    photoIds,
    points: [{ locationId }],
  }), deps());
  const confirmed = await confirmSellerChangeSet(sellerUserId, set.id, deps());
  const offerId = confirmed.items[0]!.resultOffer!.id;
  const ctx = await loadReportContext(offerId, 'ru', deps());
  return { offerId, cardId: ctx.evidence.cardId, version: ctx.evidence.version, changeSetId: set.id };
}

beforeAll(async () => {
  conn = await connectTestDatabase();
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.BUYER_REPORTS_LOCAL_TESTING = '1';
  process.env.IDENTITY_OTP_HMAC_SECRET_HEX = '1'.repeat(64);
  process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX = '2'.repeat(64);
  process.env.SEARCH_EVENTS_ORIGIN = 'test';
  process.env.BUYER_ACTION_EVENTS_ORIGIN = 'test';
});

beforeEach(async () => {
  resetPublicRateLimiter();
  process.env.PUBLIC_RATE_LIMIT_MODE = 'off';
  await clean();
  for (let i = 0; i < USERS.length; i += 1) {
    await conn.pool.query('INSERT INTO users(id, phone_e164, created_at) VALUES($1, $2, $3)', [USERS[i], PHONES[i], NOW]);
  }
  await conn.pool.query(
    'INSERT INTO auth_sessions(id, user_id, token_digest, created_at, expires_at) VALUES($1, $2, $3, $4, $5)',
    [randomUUID(), buyerUserId, digestSessionToken(buyerSessionToken), NOW, new Date(NOW.getTime() + 86_400_000)],
  );
  const setup = await setupSeller(sellerUserId, {
    seller: { displayName: 'Продавец периметра P3' },
    location: { name: 'Точка P3', type: 'shop', addressText: 'ул. Абая, 10' },
  }, deps());
  sellerId = setup.id;
  locationId = setup.locations[0]!.id;
  for (const photoId of PHOTOS) {
    await conn.pool.query('INSERT INTO photos(id, owner_user_id, width, height) VALUES($1, $2, 600, 400)', [photoId, sellerUserId]);
  }
});

afterAll(async () => {
  resetPublicRateLimiter();
  await clean();
  process.env.DATABASE_URL = savedEnv.DATABASE_URL;
  process.env.BUYER_REPORTS_LOCAL_TESTING = savedEnv.BUYER_REPORTS_LOCAL_TESTING;
  process.env.IDENTITY_OTP_HMAC_SECRET_HEX = savedEnv.IDENTITY_OTP_HMAC_SECRET_HEX;
  process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX = savedEnv.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX;
  process.env.PUBLIC_RATE_LIMIT_MODE = savedEnv.PUBLIC_RATE_LIMIT_MODE;
  process.env.SEARCH_EVENTS_ORIGIN = savedEnv.SEARCH_EVENTS_ORIGIN;
  process.env.BUYER_ACTION_EVENTS_ORIGIN = savedEnv.BUYER_ACTION_EVENTS_ORIGIN;
  await conn.pool.end();
});

describe('P3 moderation retention purge (PostgreSQL 18)', () => {
  it('reads MODERATION_RETENTION_DAYS with 365 default and 30..3650 bounds', () => {
    expect(readModerationRetentionConfig({}).retentionDays).toBe(365);
    expect(readModerationRetentionConfig({ MODERATION_RETENTION_DAYS: '180' }).retentionDays).toBe(180);
    expect(readModerationRetentionConfig({ MODERATION_RETENTION_DAYS: '10' }).retentionDays).toBe(365);
    expect(readModerationRetentionConfig({ MODERATION_RETENTION_DAYS: 'bad' }).retentionDays).toBe(365);
  });

  it('purges only closed >365d reports and ended unreferenced >365d removals while preserving open reports, active/referenced removals, visit_outcomes, and photos', async () => {
    const o1 = await publishOffer('P3 яблоко 1', [photoOldId]);
    const o2 = await publishOffer('P3 яблоко 2', [photoKeepId]);
    const o3 = await publishOffer('P3 яблоко 3');
    const o4 = await publishOffer('P3 яблоко 4');
    const o5 = await publishOffer('P3 яблоко 5');

    const p = conn.pool;
    const digest = createHash('sha256').update('decision').digest('hex');

    // Removal 1: ended (restored) 400d ago, referenced ONLY by old closed Report A -> SHOULD BE DELETED
    const removalOldLinkedId = randomUUID();
    await p.query(
      `INSERT INTO offer_card_removals(id, card_id, seller_id, reason, removed_by_user_id, removed_at, restored_at, restored_by_user_id)
       VALUES($1, $2, $3, 'other', $4, $5, $6, $4)`,
      [removalOldLinkedId, o1.cardId, sellerId, operatorUserId, daysAgo(410), daysAgo(400)],
    );

    // Removal 2: ended (restored) 400d ago, referenced by RECENT closed Report C (30d ago) -> MUST BE PRESERVED
    const removalOldStillReferencedId = randomUUID();
    await p.query(
      `INSERT INTO offer_card_removals(id, card_id, seller_id, reason, removed_by_user_id, removed_at, restored_at, restored_by_user_id)
       VALUES($1, $2, $3, 'other', $4, $5, $6, $4)`,
      [removalOldStillReferencedId, o2.cardId, sellerId, operatorUserId, daysAgo(410), daysAgo(400)],
    );

    // Removal 3: ended (cleared) 400d ago, unreferenced -> SHOULD BE DELETED
    const removalOldClearedId = randomUUID();
    await p.query(
      `INSERT INTO offer_card_removals(id, card_id, seller_id, reason, removed_by_user_id, removed_at, cleared_at, cleared_by_change_set_id)
       VALUES($1, $2, $3, 'other', $4, $5, $6, $7)`,
      [removalOldClearedId, o3.cardId, sellerId, operatorUserId, daysAgo(410), daysAgo(400), o3.changeSetId],
    );

    // Removal 4: ACTIVE (restored_at IS NULL AND cleared_at IS NULL) 400d ago -> MUST BE PRESERVED
    const removalActiveOldId = randomUUID();
    await p.query(
      `INSERT INTO offer_card_removals(id, card_id, seller_id, reason, removed_by_user_id, removed_at)
       VALUES($1, $2, $3, 'other', $4, $5)`,
      [removalActiveOldId, o4.cardId, sellerId, operatorUserId, daysAgo(400)],
    );

    // Removal 5: ended (restored) 100d ago, unreferenced (<365d) -> MUST BE PRESERVED
    const removalRecentEndedId = randomUUID();
    await p.query(
      `INSERT INTO offer_card_removals(id, card_id, seller_id, reason, removed_by_user_id, removed_at, restored_at, restored_by_user_id)
       VALUES($1, $2, $3, 'other', $4, $5, $6, $4)`,
      [removalRecentEndedId, o5.cardId, sellerId, operatorUserId, daysAgo(110), daysAgo(100)],
    );

    const evidence = JSON.stringify({ cardId: o1.cardId, version: o1.version, title: 'P3' });

    // Report A: closed 400d ago, linked to removalOldLinkedId, with photo link, receipt, and visit_outcome -> SHOULD BE DELETED
    const reportOldClosedId = randomUUID();
    await p.query(
      `INSERT INTO offer_reports(id, reporter_user_id, offer_id, card_id, card_version, reason, buyer_text, selected_photo_id, evidence, created_at, closed_at, closed_by_user_id, disposition, moderation_id, decision_digest)
       VALUES($1, $2, $3, $4, $5, 'photo_mismatch', 'old text', $6, $7::jsonb, $8, $9, $10, 'removed', $11, $12)`,
      [reportOldClosedId, buyerUserId, o1.offerId, o1.cardId, o1.version, photoOldId, evidence, daysAgo(405), daysAgo(400), operatorUserId, removalOldLinkedId, digest],
    );
    await p.query('INSERT INTO offer_report_photos(report_id, photo_id) VALUES($1, $2)', [reportOldClosedId, photoOldId]);
    await p.query('INSERT INTO offer_report_receipts(user_id, submission_id, report_id, input_digest) VALUES($1, $2, $3, $4)', [buyerUserId, randomUUID(), reportOldClosedId, digest]);

    const visitOutcomeId = randomUUID();
    await p.query(
      `INSERT INTO visit_outcomes(id, offer_id, card_id, location_id, seller_id, card_version, outcome, reason, reporter_user_id, visitor_key_hash, is_verified, report_id, created_at)
       VALUES($1, $2, $3, $4, $5, $6, 'problem', 'photo_mismatch', $7, $8, true, $9, $10)`,
      [visitOutcomeId, o1.offerId, o1.cardId, locationId, sellerId, o1.version, buyerUserId, 'a'.repeat(64), reportOldClosedId, daysAgo(405)],
    );

    // Report B: OPEN (`closed_at IS NULL`) created 400d ago -> MUST NEVER BE DELETED
    const reportOldOpenId = randomUUID();
    await p.query(
      `INSERT INTO offer_reports(id, reporter_user_id, offer_id, card_id, card_version, reason, buyer_text, evidence, created_at)
       VALUES($1, $2, $3, $4, $5, 'price_mismatch', 'still open', $6::jsonb, $7)`,
      [reportOldOpenId, buyerUserId, o3.offerId, o3.cardId, o3.version, evidence, daysAgo(400)],
    );

    // Report C: closed 30d ago (<365d), referencing removalOldStillReferencedId -> MUST BE PRESERVED (and protects Removal 2)
    const reportRecentClosedId = randomUUID();
    await p.query(
      `INSERT INTO offer_reports(id, reporter_user_id, offer_id, card_id, card_version, reason, buyer_text, evidence, created_at, closed_at, closed_by_user_id, disposition, moderation_id, decision_digest)
       VALUES($1, $2, $3, $4, $5, 'price_mismatch', 'recent', $6::jsonb, $7, $8, $9, 'removed', $10, $11)`,
      [reportRecentClosedId, buyerUserId, o2.offerId, o2.cardId, o2.version, evidence, daysAgo(35), daysAgo(30), operatorUserId, removalOldStillReferencedId, digest],
    );

    // 1. Dry run reports exact counts without deleting anything
    const dry = await purgeModerationRecords(conn.db, { retentionDays: 365, now: NOW, dryRun: true });
    expect(dry.reportsDeleted).toBe(1);
    expect(dry.removalsDeleted).toBe(2);

    const reportsBefore = await p.query('SELECT id FROM offer_reports WHERE id = ANY($1::uuid[])', [[reportOldClosedId, reportOldOpenId, reportRecentClosedId]]);
    expect(reportsBefore.rows).toHaveLength(3);

    // 2. Live purge executes safely
    const live = await purgeModerationRecords(conn.db, { retentionDays: 365, now: NOW, dryRun: false });
    expect(live.reportsDeleted).toBe(1);
    expect(live.removalsDeleted).toBe(2);
    expect(live.oldestRemainingReportDays).toBe(30);
    expect(live.oldestRemainingRemovalDays).toBe(400); // Removal 2 stays because Report C references it

    // Verify exact remaining reports
    const remainingReports = (await p.query<{ id: string }>('SELECT id FROM offer_reports WHERE id = ANY($1::uuid[])', [[reportOldClosedId, reportOldOpenId, reportRecentClosedId]])).rows.map((r) => r.id);
    expect(remainingReports).not.toContain(reportOldClosedId);
    expect(remainingReports).toContain(reportOldOpenId);
    expect(remainingReports).toContain(reportRecentClosedId);

    // Verify cascaded children removed
    expect((await p.query('SELECT 1 FROM offer_report_photos WHERE report_id = $1', [reportOldClosedId])).rows).toHaveLength(0);
    expect((await p.query('SELECT 1 FROM offer_report_receipts WHERE report_id = $1', [reportOldClosedId])).rows).toHaveLength(0);

    // Verify visit_outcomes preserved with report_id = NULL and photos untouched
    const vo = await p.query<{ id: string; report_id: string | null }>('SELECT id, report_id FROM visit_outcomes WHERE id = $1', [visitOutcomeId]);
    expect(vo.rows).toEqual([{ id: visitOutcomeId, report_id: null }]);
    const remainingPhotos = await p.query('SELECT id FROM photos WHERE id = ANY($1::uuid[])', [PHOTOS]);
    expect(remainingPhotos.rows).toHaveLength(2);

    // Verify exact remaining removals
    const remainingRemovals = (await p.query<{ id: string }>(
      'SELECT id FROM offer_card_removals WHERE id = ANY($1::uuid[])',
      [[removalOldLinkedId, removalOldStillReferencedId, removalOldClearedId, removalActiveOldId, removalRecentEndedId]],
    )).rows.map((r) => r.id);
    expect(remainingRemovals).not.toContain(removalOldLinkedId);
    expect(remainingRemovals).not.toContain(removalOldClearedId);
    expect(remainingRemovals).toContain(removalOldStillReferencedId);
    expect(remainingRemovals).toContain(removalActiveOldId);
    expect(remainingRemovals).toContain(removalRecentEndedId);

    // 3. Idempotent re-run deletes 0
    const second = await purgeModerationRecords(conn.db, { retentionDays: 365, now: NOW, dryRun: false });
    expect(second.reportsDeleted).toBe(0);
    expect(second.removalsDeleted).toBe(0);
  });
});

describe('P3 public POST & GET search-event rate limits at HTTP route seams', () => {
  it('rate-limits POST /api/search at 60/min per HMAC-IP and isolates sources', async () => {
    process.env.PUBLIC_RATE_LIMIT_MODE = 'trusted-proxy';
    const makeReq = (ip: string) => new Request('http://localhost/api/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-kaida-client-ip': ip },
      body: JSON.stringify({ q: 'p3_rl_probe_post', buyerLocation: { latitude: 43.238, longitude: 76.945 } }),
    });

    for (let i = 0; i < 60; i += 1) {
      const res = await searchPostRoute(makeReq('198.51.100.21'));
      expect(res.status).toBe(200);
    }

    const blocked = await searchPostRoute(makeReq('198.51.100.21'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('cache-control')).toBe('no-store');
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = await blocked.json() as { error: { code: string } };
    expect(body.error.code).toBe('RATE_LIMITED');

    // Different IP is unaffected
    const otherIp = await searchPostRoute(makeReq('198.51.100.22'));
    expect(otherIp.status).toBe(200);
  });

  it('caps GET /api/search?intent=submit search_events writes at 30/min while keeping 200 search responses', async () => {
    process.env.PUBLIC_RATE_LIMIT_MODE = 'trusted-proxy';
    const probeQuery = 'пробапериметра';

    for (let i = 0; i < 35; i += 1) {
      const req = new Request(`http://localhost/api/search?q=${encodeURIComponent(probeQuery)}&intent=submit`, {
        method: 'GET',
        headers: { 'x-kaida-client-ip': '198.51.100.31' },
      });
      const res = await searchGetRoute(req);
      expect(res.status).toBe(200);
    }

    const recorded = await conn.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM search_events WHERE query_normalized = $1',
      [probeQuery],
    );
    expect(Number(recorded.rows[0]?.count ?? 0)).toBe(30);
  });

  it('rate-limits POST /api/offers/[id]/action-events at 40/min per HMAC-IP', async () => {
    process.env.PUBLIC_RATE_LIMIT_MODE = 'trusted-proxy';
    const offer = await publishOffer('P3 товар кликов');

    for (let i = 0; i < 40; i += 1) {
      const req = new NextRequest(`http://localhost/api/offers/${offer.offerId}/action-events`, {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          origin: 'http://localhost',
          host: 'localhost',
          'x-kaida-client-ip': '198.51.100.41',
        },
        body: JSON.stringify({ action: 'route', surface: 'search' }),
      });
      const res = await actionEventsRoute(req, { params: Promise.resolve({ id: offer.offerId }) });
      expect(res.status).toBe(204);
    }

    const blockedReq = new NextRequest(`http://localhost/api/offers/${offer.offerId}/action-events`, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        origin: 'http://localhost',
        host: 'localhost',
        'x-kaida-client-ip': '198.51.100.41',
      },
      body: JSON.stringify({ action: 'route', surface: 'search' }),
    });
    const blocked = await actionEventsRoute(blockedReq, { params: Promise.resolve({ id: offer.offerId }) });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('cache-control')).toBe('no-store');
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = await blocked.json() as { error: { code: string } };
    expect(body.error.code).toBe('RATE_LIMITED');
  });

  it('blocks cookieless guest POST /api/offers/[id]/visit-outcome after 3/15m, blocks cookied guests after 15/15m, and allows 30/15m for authenticated users', async () => {
    process.env.PUBLIC_RATE_LIMIT_MODE = 'trusted-proxy';
    const offer = await publishOffer('P3 товар исхода');

    // Guest resetting cookies every time (no Cookie header -> minted fresh kaida_visitor on every call) is capped at 3/15m in PH4
    let visitorCookie = '';
    for (let i = 0; i < 3; i += 1) {
      const req = new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost',
          host: 'localhost',
          'x-kaida-client-ip': '198.51.100.51',
        },
        body: JSON.stringify({
          submissionId: randomUUID(),
          version: offer.version,
          locale: 'ru',
          outcome: 'matched',
        }),
      });
      const res = await visitOutcomeRoute(req, { params: Promise.resolve({ id: offer.offerId }) });
      expect(res.status).toBe(200);
      const setCookie = res.headers.get('set-cookie');
      if (setCookie && !visitorCookie) visitorCookie = setCookie.split(';')[0]!;
    }

    const cookielessBlockedReq = new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
        host: 'localhost',
        'x-kaida-client-ip': '198.51.100.51',
      },
      body: JSON.stringify({
        submissionId: randomUUID(),
        version: offer.version,
        locale: 'ru',
        outcome: 'matched',
      }),
    });
    const guestBlocked = await visitOutcomeRoute(cookielessBlockedReq, { params: Promise.resolve({ id: offer.offerId }) });
    expect(guestBlocked.status).toBe(429);
    expect(guestBlocked.headers.get('cache-control')).toBe('no-store');
    expect(Number(guestBlocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await guestBlocked.json()) as { error: { code: string } }).error.code).toBe('RATE_LIMITED');

    // Guests carrying kaida_visitor still have the 15/15m HTTP ceiling (3 already consumed above + 12 more = 15, 16th -> 429)
    for (let i = 3; i < 15; i += 1) {
      const req = new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost',
          host: 'localhost',
          cookie: visitorCookie,
          'x-kaida-client-ip': '198.51.100.51',
        },
        body: JSON.stringify({
          submissionId: randomUUID(),
          version: offer.version,
          locale: 'ru',
          outcome: 'matched',
        }),
      });
      const res = await visitOutcomeRoute(req, { params: Promise.resolve({ id: offer.offerId }) });
      expect(res.status).not.toBe(429);
    }

    const cookiedGuestBlocked = await visitOutcomeRoute(
      new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost',
          host: 'localhost',
          cookie: visitorCookie,
          'x-kaida-client-ip': '198.51.100.51',
        },
        body: JSON.stringify({
          submissionId: randomUUID(),
          version: offer.version,
          locale: 'ru',
          outcome: 'matched',
        }),
      }),
      { params: Promise.resolve({ id: offer.offerId }) },
    );
    expect(cookiedGuestBlocked.status).toBe(429);

    // Authenticated user gets 30/15m limit (does not hit 429 on request #16, hits 429 on #31)
    for (let i = 0; i < 30; i += 1) {
      const req = new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost',
          host: 'localhost',
          cookie: `${SESSION_COOKIE_NAME}=${buyerSessionToken}`,
          'x-kaida-client-ip': '198.51.100.52',
        },
        body: JSON.stringify({
          submissionId: randomUUID(),
          version: offer.version,
          locale: 'ru',
          outcome: 'matched',
        }),
      });
      const res = await visitOutcomeRoute(req, { params: Promise.resolve({ id: offer.offerId }) });
      expect(res.status).not.toBe(429);
    }

    const authBlockedReq = new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
        host: 'localhost',
        cookie: `${SESSION_COOKIE_NAME}=${buyerSessionToken}`,
        'x-kaida-client-ip': '198.51.100.52',
      },
      body: JSON.stringify({
        submissionId: randomUUID(),
        version: offer.version,
        locale: 'ru',
        outcome: 'matched',
      }),
    });
    const authBlocked = await visitOutcomeRoute(authBlockedReq, { params: Promise.resolve({ id: offer.offerId }) });
    expect(authBlocked.status).toBe(429);
    expect(authBlocked.headers.get('cache-control')).toBe('no-store');
    expect(Number(authBlocked.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
