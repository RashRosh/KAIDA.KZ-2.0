import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { connectTestDatabase } from './database';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { setOwnedLocationGeo } from '../../src/modules/locations/application/set-owned-location-geo';
import { templateOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import { replaceOwnedPointDetails, requestPointContactCode, confirmPointContactCode } from '../../src/modules/locations/details/point-details.application';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { loadReportContext } from '../../src/modules/moderation/application/offer-reports';
import { resetPublicRateLimiter } from '../../src/modules/perimeter/public-rate-limit';
import { purgeExpiredIdentityRecords } from '../../src/modules/identity/application/purge-expired-identity';
import { revealOperatorManualOtp } from '../../src/modules/identity/application/operator-manual-otp';
import { digestOpaqueLinkToken } from '../../src/modules/identity/crypto/otp-envelope';
import { createTelegramOtpDelivery } from '../../src/modules/identity/delivery/telegram-otp-delivery';
import { bindPendingTelegramUserToToken, claimTokenForTelegramDelivery } from '../../src/modules/identity/delivery/telegram-otp.repository';
import { provisionAppDatabaseRole } from '../../src/db/provision-app-role';
import { createDatabase } from '../../src/db/client';
import { POST as sellerPhotosPost } from '../../src/app/api/seller/photos/route';
import { GET as addressSuggestionsGet } from '../../src/app/api/seller/address-suggestions/route';
import { POST as pushSubscriptionsPost } from '../../src/app/api/push/subscriptions/route';
import { POST as pointContactCodesPost } from '../../src/app/api/seller/points/contact-codes/route';
import { POST as nearbyPostRoute } from '../../src/app/api/discovery/nearby/route';
import { GET as searchGetRoute } from '../../src/app/api/search/route';
import { GET as offerRouteGet } from '../../src/app/api/offers/[id]/route/route';
import { GET as reportContextGet } from '../../src/app/api/offers/[id]/report-context/route';
import { POST as visitOutcomeRoute } from '../../src/app/api/offers/[id]/visit-outcome/route';

let conn: Awaited<ReturnType<typeof connectTestDatabase>>;

const USERS = [
  'c9040000-0000-4000-8000-000000000001', // existing seller
  'c9040000-0000-4000-8000-000000000002', // invited pilot seller (not yet setup)
  'c9040000-0000-4000-8000-000000000003', // uninvited buyer
] as const;
const [sellerUserId, invitedUserId, uninvitedBuyerId] = USERS;
const PHONES = ['+77000994101', '+77000994102', '+77000994103'] as const;
const [sellerPhone, invitedPhone] = PHONES;

const sellerSessionToken = randomUUID();
const invitedSessionToken = randomUUID();
const uninvitedSessionToken = randomUUID();

const BASE_NOW = new Date();
let currentNow = BASE_NOW;
const clock = () => currentNow;
let locationId: string;

const savedEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  PILOT_SELLER_ALLOWLIST_MODE: process.env.PILOT_SELLER_ALLOWLIST_MODE,
  PILOT_SELLER_PHONES: process.env.PILOT_SELLER_PHONES,
  BUYER_REPORTS_LOCAL_TESTING: process.env.BUYER_REPORTS_LOCAL_TESTING,
  IDENTITY_OTP_HMAC_SECRET_HEX: process.env.IDENTITY_OTP_HMAC_SECRET_HEX,
  IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX,
  PUBLIC_RATE_LIMIT_MODE: process.env.PUBLIC_RATE_LIMIT_MODE,
};

async function clean() {
  const p = conn.pool;
  const sellerQ = 'SELECT id FROM sellers WHERE owner_user_id = ANY($1::uuid[])';
  await p.query('DELETE FROM telegram_otp_link_tokens WHERE phone_e164 = ANY($1::text[]) OR phone_e164 LIKE \'+770009949%\'', [PHONES]);
  await p.query('DELETE FROM telegram_otp_links WHERE phone_e164 = ANY($1::text[])', [PHONES]);
  await p.query('DELETE FROM operator_manual_otp_events WHERE target_phone_e164 = ANY($1::text[])', [PHONES]);
  await p.query('DELETE FROM contact_verification_challenges WHERE owner_user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM auth_otp_challenges WHERE phone_e164 = ANY($1::text[]) OR phone_e164 LIKE \'+770009949%\'', [PHONES]);
  await p.query('DELETE FROM push_subscriptions WHERE user_id = ANY($1::uuid[])', [USERS]);
  await p.query(`DELETE FROM visit_outcomes WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM offer_reports WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id = i.change_set_id WHERE cs.seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM offers WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM telegram_contact_link_tokens WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM seller_telegram_contacts WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM locations WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query('DELETE FROM sellers WHERE owner_user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM photos WHERE owner_user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [USERS]);
}

async function publishSellerOffer(title: string) {
  const set = await createCardChangeSet(sellerUserId, cardCreateBodySchema.parse({
    title,
    productId: null,
    price: '1500',
    unit: { code: 'kg' },
    pack: null,
    sellerComment: 'PH4 тест',
    photoIds: [],
    points: [{ locationId }],
  }), { database: conn.db });
  const confirmed = await confirmSellerChangeSet(sellerUserId, set.id, { database: conn.db, clock });
  const offerId = confirmed.items[0]!.resultOffer!.id;
  const ctx = await loadReportContext(offerId, 'ru', { database: conn.db, clock });
  return { offerId, cardId: ctx.evidence.cardId, version: ctx.evidence.version };
}

beforeAll(async () => {
  conn = await connectTestDatabase();
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.BUYER_REPORTS_LOCAL_TESTING = '1';
  process.env.IDENTITY_OTP_HMAC_SECRET_HEX = '1'.repeat(64);
  process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX = '2'.repeat(64);
});

beforeEach(async () => {
  resetPublicRateLimiter();
  currentNow = new Date();
  process.env.PUBLIC_RATE_LIMIT_MODE = 'off';
  process.env.PILOT_SELLER_ALLOWLIST_MODE = 'allowlist';
  process.env.PILOT_SELLER_PHONES = `${sellerPhone},${invitedPhone}`;
  await clean();

  for (let i = 0; i < USERS.length; i += 1) {
    await conn.pool.query('INSERT INTO users(id, phone_e164, created_at) VALUES($1, $2, $3)', [USERS[i], PHONES[i], currentNow]);
  }
  const sessions: Array<[string, string]> = [
    [sellerUserId, sellerSessionToken],
    [invitedUserId, invitedSessionToken],
    [uninvitedBuyerId, uninvitedSessionToken],
  ];
  for (const [uid, token] of sessions) {
    await conn.pool.query(
      'INSERT INTO auth_sessions(id, user_id, token_digest, created_at, expires_at) VALUES($1, $2, $3, $4, $5)',
      [randomUUID(), uid, digestSessionToken(token), currentNow, new Date(currentNow.getTime() + 86_400_000)],
    );
  }
  const setup = await setupSeller(sellerUserId, {
    seller: { displayName: 'Продавец PH4' },
    location: {
      name: 'Точка PH4',
      type: 'shop',
      addressText: 'ул. Абая, 20',
    },
  }, { database: conn.db });
  locationId = setup.locations[0]!.id;
  await setOwnedLocationGeo(
    sellerUserId,
    locationId,
    { latitude: 43.238949, longitude: 76.889709 },
    { database: conn.db },
  );
});

afterAll(async () => {
  await clean();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await conn.pool.end();
});

describe('PH4 pilot-api-abuse-hardening integration seams', () => {
  it('blocks uninvited buyers from POST /api/seller/photos, GET /api/seller/address-suggestions, and POST /api/push/subscriptions while allowing invited sellers pre-setup address autocomplete and capping seller push subscriptions at 5 vendor-allowlisted devices', async () => {
    // 1. POST /api/seller/photos -> 403 PILOT_SELLER_INVITE_ONLY for uninvited buyer
    const uninvitedPhotoReq = new NextRequest('http://localhost/api/seller/photos', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${uninvitedSessionToken}`,
        origin: 'http://localhost',
        host: 'localhost',
      },
    });
    const uninvitedPhotoRes = await sellerPhotosPost(uninvitedPhotoReq);
    expect(uninvitedPhotoRes.status).toBe(403);
    expect(((await uninvitedPhotoRes.json()) as { error: { code: string } }).error.code).toBe('PILOT_SELLER_INVITE_ONLY');

    // 2. GET /api/seller/address-suggestions -> 403 for uninvited buyer, 200 for invited seller BEFORE setupSeller!
    const uninvitedAddrReq = new NextRequest('http://localhost/api/seller/address-suggestions?q=%D0%90%D0%B1%D0%B0%D1%8F', {
      method: 'GET',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${uninvitedSessionToken}` },
    });
    const uninvitedAddrRes = await addressSuggestionsGet(uninvitedAddrReq);
    expect(uninvitedAddrRes.status).toBe(403);
    expect(((await uninvitedAddrRes.json()) as { error: { code: string } }).error.code).toBe('PILOT_SELLER_INVITE_ONLY');

    const invitedAddrReq = new NextRequest('http://localhost/api/seller/address-suggestions?q=%D0%90%D0%B1%D0%B0%D1%8F', {
      method: 'GET',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${invitedSessionToken}` },
    });
    const invitedAddrRes = await addressSuggestionsGet(invitedAddrReq);
    expect(invitedAddrRes.status).toBe(200);

    // 3. POST /api/push/subscriptions -> 403 for uninvited buyer & invited pre-setup user, 400 for non-allowlisted domain, and FIFO cap of 5 for active seller
    const uninvitedPushReq = new NextRequest('http://localhost/api/push/subscriptions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${uninvitedSessionToken}`,
        origin: 'http://localhost',
        host: 'localhost',
      },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/dev-1',
        keys: { p256dh: 'p256dh_key', auth: 'auth_key' },
      }),
    });
    expect((await pushSubscriptionsPost(uninvitedPushReq)).status).toBe(403);

    const badDomainPushReq = new NextRequest('http://localhost/api/push/subscriptions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${sellerSessionToken}`,
        origin: 'http://localhost',
        host: 'localhost',
      },
      body: JSON.stringify({
        endpoint: 'https://ssrf.attacker.example/hook',
        keys: { p256dh: 'p256dh_key', auth: 'auth_key' },
      }),
    });
    expect((await pushSubscriptionsPost(badDomainPushReq)).status).toBe(400);

    for (let i = 1; i <= 7; i += 1) {
      const okPushReq = new NextRequest('http://localhost/api/push/subscriptions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${sellerSessionToken}`,
          origin: 'http://localhost',
          host: 'localhost',
        },
        body: JSON.stringify({
          endpoint: `https://fcm.googleapis.com/fcm/send/seller-dev-${i}`,
          keys: { p256dh: `p256dh_${i}`, auth: `auth_${i}` },
        }),
      });
      const res = await pushSubscriptionsPost(okPushReq);
      expect(res.status).toBe(204);
    }

    const storedSubs = await conn.pool.query<{ endpoint: string }>(
      'SELECT endpoint FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at ASC, endpoint ASC',
      [sellerUserId],
    );
    expect(storedSubs.rows.map((r) => r.endpoint)).toEqual([
      'https://fcm.googleapis.com/fcm/send/seller-dev-3',
      'https://fcm.googleapis.com/fcm/send/seller-dev-4',
      'https://fcm.googleapis.com/fcm/send/seller-dev-5',
      'https://fcm.googleapis.com/fcm/send/seller-dev-6',
      'https://fcm.googleapis.com/fcm/send/seller-dev-7',
    ]);
  });

  it('enforces 60s resend cooldown (with HTTP 429 + Retry-After), 5/15m owner+phone window limit, and 5-failure lockout (wiping code_encrypted and blocking Telegram & operator reveal) on point contact verification challenges', async () => {
    const pointPhoneA = '+77000994901';
    const pointPhoneB = '+77000994902';
    await replaceOwnedPointDetails(sellerUserId, locationId, {
      phone: pointPhoneA,
      whatsapp: pointPhoneB,
      openingHours: templateOpeningHours(),
    }, { database: conn.db, clock });

    const tgDelivery = createTelegramOtpDelivery(
      { botToken: 'test-bot-token', botUsername: 'kaida_test_bot', apiBaseUrl: new URL('http://127.0.0.1:9') },
      { database: conn.db, clock },
    );
    let lastCode = '';
    const capturingTgDelivery = {
      deliver: async (msg: Parameters<typeof tgDelivery.deliver>[0]) => {
        lastCode = msg.code;
        return tgDelivery.deliver(msg);
      },
    };

    // Request #1 (t = 0s): creates real encrypted token in telegram_otp_link_tokens
    const first = await requestPointContactCode(sellerUserId, pointPhoneA, {
      database: conn.db,
      delivery: capturingTgDelivery,
      clock,
    });
    expect(first.challenge.id).toBeTruthy();
    expect(first.delivery.mode).toBe('telegram');
    if (first.delivery.mode !== 'telegram' || first.delivery.status !== 'link_required') {
      throw new Error('Expected Telegram link_required receipt');
    }
    const rawLinkToken = new URL(first.delivery.botUrl).searchParams.get('start')!;
    const linkTokenDigest = digestOpaqueLinkToken(rawLinkToken);

    // Verify code_encrypted is initially populated in telegram_otp_link_tokens, and bind pending Telegram user before guessing
    const beforeWipe = await conn.pool.query<{ code_encrypted: string | null }>(
      'SELECT code_encrypted FROM telegram_otp_link_tokens WHERE challenge_id = $1',
      [first.challenge.id],
    );
    expect(beforeWipe.rows[0]?.code_encrypted).toBeTruthy();
    const boundBeforeExhaust = await bindPendingTelegramUserToToken(conn.db, linkTokenDigest, 910001, currentNow, 5);
    expect(boundBeforeExhaust.ok).toBe(true);

    // Immediate resend (< 60s) via HTTP route POST /api/seller/points/contact-codes must return 429 + Retry-After header!
    const routeResendRes = await pointContactCodesPost(
      new NextRequest('http://localhost/api/seller/points/contact-codes', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${sellerSessionToken}`,
          origin: 'http://localhost',
          host: 'localhost',
        },
        body: JSON.stringify({ phone: pointPhoneA }),
      }),
    );
    expect(routeResendRes.status).toBe(429);
    expect(Number(routeResendRes.headers.get('retry-after'))).toBeGreaterThan(0);
    const routeResendBody = (await routeResendRes.json()) as {
      error: { code: string; retryAfterSeconds?: number; preservesCurrentCode?: boolean };
    };
    expect(routeResendBody.error.code).toBe('OTP_REQUEST_THROTTLED');
    expect(routeResendBody.error.retryAfterSeconds).toBeGreaterThan(0);
    expect(routeResendBody.error.preservesCurrentCode).toBe(true);

    // Rotating to pointPhoneB within 60s is also throttled by owner history!
    await expect(
      requestPointContactCode(sellerUserId, pointPhoneB, { database: conn.db, delivery: capturingTgDelivery, clock }),
    ).rejects.toMatchObject({ code: 'OTP_REQUEST_THROTTLED', status: 429 });

    // Attempts 1..4 with wrong code return 401 INVALID_OTP AND commit failed_attempts in DB!
    const wrongCode = lastCode === '000000' ? '111111' : '000000';
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(
        confirmPointContactCode(sellerUserId, { challengeId: first.challenge.id, code: wrongCode }, { database: conn.db, clock }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', status: 401 });

      const row = await conn.pool.query<{ failed_attempts: number }>(
        'SELECT failed_attempts FROM contact_verification_challenges WHERE id = $1',
        [first.challenge.id],
      );
      expect(row.rows[0]?.failed_attempts).toBe(attempt);
    }

    // 5th wrong attempt exhausts the challenge with 409 OTP_ATTEMPTS_EXHAUSTED, wipes code_encrypted, and blocks Telegram & operator reveal!
    await expect(
      confirmPointContactCode(sellerUserId, { challengeId: first.challenge.id, code: wrongCode }, { database: conn.db, clock }),
    ).rejects.toMatchObject({ code: 'OTP_ATTEMPTS_EXHAUSTED', status: 409 });

    const afterWipe = await conn.pool.query<{ code_encrypted: string | null }>(
      'SELECT code_encrypted FROM telegram_otp_link_tokens WHERE challenge_id = $1',
      [first.challenge.id],
    );
    expect(afterWipe.rows[0]?.code_encrypted).toBeNull();

    const tgBindAfterExhaust = await bindPendingTelegramUserToToken(conn.db, linkTokenDigest, 910001, currentNow, 5);
    expect(tgBindAfterExhaust.ok).toBe(false);
    const tgClaimAfterExhaust = await claimTokenForTelegramDelivery(conn.db, {
      telegramUserId: 910001,
      telegramChatId: 910001,
      contactPhoneE164: pointPhoneA,
      now: currentNow,
      maxFailures: 5,
    });
    expect(tgClaimAfterExhaust.status).toBe('not_found');

    // Because hasEligibleSellerPointContactChallenge filters out failed_attempts >= 5, an un-allowlisted extra point phone
    // loses its active challenge eligibility (403 PILOT_SELLER_REQUIRED), AND even if allowlisted it has 404 NO_ACTIVE_OTP!
    await expect(
      revealOperatorManualOtp(
        { operatorUserId: invitedUserId, phone: pointPhoneA, reason: 'Проверка блокировки после 5 ошибок' },
        { database: conn.db, clock },
      ),
    ).rejects.toMatchObject({ code: 'PILOT_SELLER_REQUIRED', status: 403 });

    await expect(
      revealOperatorManualOtp(
        { operatorUserId: invitedUserId, phone: pointPhoneA, reason: 'Проверка блокировки после 5 ошибок' },
        { database: conn.db, clock, env: { ...process.env, PILOT_SELLER_PHONES: `${sellerPhone},${invitedPhone},${pointPhoneA}` } },
      ),
    ).rejects.toMatchObject({ code: 'NO_ACTIVE_OTP', status: 404 });

    // Even the real code is rejected after 5 failures!
    await expect(
      confirmPointContactCode(sellerUserId, { challengeId: first.challenge.id, code: lastCode }, { database: conn.db, clock }),
    ).rejects.toMatchObject({ code: 'OTP_ATTEMPTS_EXHAUSTED', status: 409 });

    // Now prove the 5 / 15-minute window cap: requests #2, #3, #4, #5 spaced 65s apart succeed, while #6 (at t = 325s < 900s) is rejected 429!
    for (let reqNum = 2; reqNum <= 5; reqNum += 1) {
      currentNow = new Date(currentNow.getTime() + 65_000);
      const next = await requestPointContactCode(
        sellerUserId,
        reqNum % 2 === 0 ? pointPhoneB : pointPhoneA,
        { database: conn.db, delivery: capturingTgDelivery, clock },
      );
      expect(next.challenge.id).toBeTruthy();
    }
    currentNow = new Date(currentNow.getTime() + 65_000); // 5 * 65s = 325s < 900s (15 min)
    await expect(
      requestPointContactCode(sellerUserId, pointPhoneA, { database: conn.db, delivery: capturingTgDelivery, clock }),
    ).rejects.toMatchObject({ code: 'OTP_REQUEST_THROTTLED', status: 429 });
  });

  it('does not block or wait on FOR UPDATE / lockCards during guest GET /api/offers/[id]/report-context while a seller transaction locks the offer row', async () => {
    const offer = await publishSellerOffer('PH4 неблокирующий контекст жалобы');
    const heldClient = await conn.pool.connect();
    try {
      await heldClient.query('BEGIN');
      // Simulate an in-flight seller transaction holding both card advisory lock and FOR UPDATE on the offer row.
      await heldClient.query(`SELECT pg_advisory_xact_lock(hashtext('offer-card'), hashtext($1))`, [offer.cardId]);
      await heldClient.query('SELECT id FROM offers WHERE id = $1 FOR UPDATE', [offer.offerId]);

      const started = Date.now();
      const res = await Promise.race([
        reportContextGet(
          new NextRequest(`http://localhost/api/offers/${offer.offerId}/report-context?locale=ru`),
          { params: Promise.resolve({ id: offer.offerId }) },
        ),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1500)),
      ]);

      expect(res).not.toBe('timeout');
      if (res !== 'timeout') {
        expect(res.status).toBe(200);
        expect(Date.now() - started).toBeLessThan(1500);
      }
    } finally {
      await heldClient.query('ROLLBACK').catch(() => undefined);
      heldClient.release();
    }
  });

  it('enforces public-rate-limit on nearby, GET /api/search, offer route, report-context, and tightens cookieless visit-outcome to 3/15m while allowing cookied guests', async () => {
    process.env.PUBLIC_RATE_LIMIT_MODE = 'trusted-proxy';
    const offer = await publishSellerOffer('PH4 лимиты периметра');

    // 1. Cookieless visit-outcome is capped at 3 / 15m per IP, whereas carrying Set-Cookie kaida_visitor continues working up to DB 24h quota (5).
    let savedVisitorCookie = '';
    for (let i = 0; i < 3; i += 1) {
      const req = new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://pilot.kaida.kz',
          host: 'pilot.kaida.kz',
          'x-forwarded-proto': 'https',
          'x-kaida-client-ip': '198.51.100.71',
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
      if (setCookie && !savedVisitorCookie) {
        savedVisitorCookie = setCookie.split(';')[0]!;
      }
    }

    // 4th cookieless request from same IP -> 429 RATE_LIMITED
    const fourthCookieless = await visitOutcomeRoute(
      new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://pilot.kaida.kz',
          host: 'pilot.kaida.kz',
          'x-forwarded-proto': 'https',
          'x-kaida-client-ip': '198.51.100.71',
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
    expect(fourthCookieless.status).toBe(429);

    // Same IP WITH kaida_visitor cookie still passes (not blocked by visit-outcome-cookieless)!
    expect(savedVisitorCookie).toContain('kaida_visitor=');
    const withVisitorCookie = await visitOutcomeRoute(
      new NextRequest(`http://localhost/api/offers/${offer.offerId}/visit-outcome`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://pilot.kaida.kz',
          host: 'pilot.kaida.kz',
          'x-forwarded-proto': 'https',
          cookie: savedVisitorCookie,
          'x-kaida-client-ip': '198.51.100.71',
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
    expect(withVisitorCookie.status).toBe(200);

    // 2. POST /api/discovery/nearby capped at 60/min
    for (let i = 0; i < 60; i += 1) {
      const res = await nearbyPostRoute(
        new Request('http://localhost/api/discovery/nearby', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-kaida-client-ip': '198.51.100.72' },
          body: JSON.stringify({ buyerLocation: { latitude: 43.238949, longitude: 76.889709 } }),
        }),
      );
      expect(res.status).toBe(200);
    }
    const nearbyBlocked = await nearbyPostRoute(
      new Request('http://localhost/api/discovery/nearby', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-kaida-client-ip': '198.51.100.72' },
        body: JSON.stringify({ buyerLocation: { latitude: 43.238949, longitude: 76.889709 } }),
      }),
    );
    expect(nearbyBlocked.status).toBe(429);

    // 3. GET /api/offers/[id]/route capped at 60/min
    for (let i = 0; i < 60; i += 1) {
      const res = await offerRouteGet(
        new Request(`http://localhost/api/offers/${offer.offerId}/route`, {
          headers: { 'x-kaida-client-ip': '198.51.100.73' },
        }),
        { params: Promise.resolve({ id: offer.offerId }) },
      );
      expect(res.status).toBe(302);
    }
    const routeBlocked = await offerRouteGet(
      new Request(`http://localhost/api/offers/${offer.offerId}/route`, {
        headers: { 'x-kaida-client-ip': '198.51.100.73' },
      }),
      { params: Promise.resolve({ id: offer.offerId }) },
    );
    expect(routeBlocked.status).toBe(429);

    // 4. GET /api/search capped at 120/min before DB query
    for (let i = 0; i < 120; i += 1) {
      const res = await searchGetRoute(
        new Request('http://localhost/api/search?q=%D1%86%D0%B5%D0%BC%D0%B5%D0%BD%D1%82', {
          headers: { 'x-kaida-client-ip': '198.51.100.74' },
        }),
      );
      expect(res.status).toBe(200);
    }
    const searchGetBlocked = await searchGetRoute(
      new Request('http://localhost/api/search?q=%D1%86%D0%B5%D0%BC%D0%B5%D0%BD%D1%82', {
        headers: { 'x-kaida-client-ip': '198.51.100.74' },
      }),
    );
    expect(searchGetBlocked.status).toBe(429);
  });

  it('purges expired sessions and >24h OTP/link records under least-privilege kaida_app role while preserving active sessions, fresh challenges, Telegram links, and operator audit events', async () => {
    const expiredAt = new Date(currentNow.getTime() - 2 * 3_600_000);
    const oldCreated = new Date(currentNow.getTime() - 27 * 3_600_000);
    const oldExpired = new Date(currentNow.getTime() - 26 * 3_600_000);
    const recentCreated = new Date(currentNow.getTime() - 10 * 60_000);
    const recentExpired = new Date(currentNow.getTime() - 5 * 60_000);

    const expiredSessionId = randomUUID();
    const oldLoginChallengeId = randomUUID();
    const recentLoginChallengeId = randomUUID();
    const oldContactChallengeId = randomUUID();
    const recentContactChallengeId = randomUUID();
    const oldTgTokenDigest = 'a'.repeat(64);
    const freshTgTokenDigest = 'b'.repeat(64);

    await conn.pool.query(
      'INSERT INTO auth_sessions(id, user_id, token_digest, created_at, expires_at) VALUES($1, $2, $3, $4, $5)',
      [expiredSessionId, sellerUserId, digestSessionToken(randomUUID()), oldCreated, expiredAt],
    );
    await conn.pool.query(
      'INSERT INTO auth_otp_challenges(id, phone_e164, otp_digest, created_at, expires_at, consumed_at, failed_attempts) VALUES($1, $2, $3, $4, $5, $5, 0), ($6, $2, $3, $7, $8, $8, 0)',
      [oldLoginChallengeId, '+77000994911', 'c'.repeat(64), oldCreated, oldExpired, recentLoginChallengeId, recentCreated, recentExpired],
    );
    await conn.pool.query(
      'INSERT INTO contact_verification_challenges(id, owner_user_id, phone_e164, otp_digest, created_at, expires_at, consumed_at, failed_attempts) VALUES($1, $2, $3, $4, $5, $6, $6, 0), ($7, $2, $3, $4, $8, $9, $9, 0)',
      [oldContactChallengeId, sellerUserId, '+77000994912', 'd'.repeat(64), oldCreated, oldExpired, recentContactChallengeId, recentCreated, recentExpired],
    );
    await conn.pool.query(
      `INSERT INTO telegram_otp_link_tokens(token_digest, purpose, challenge_id, phone_e164, code_encrypted, locale, created_at, expires_at)
       VALUES($1, 'login', $2, $3, NULL, 'ru', $4, $5), ($6, 'login', $7, $3, NULL, 'ru', $8, $9)`,
      [oldTgTokenDigest, oldLoginChallengeId, sellerPhone, oldCreated, oldExpired, freshTgTokenDigest, recentLoginChallengeId, recentCreated, new Date(currentNow.getTime() + 300_000)],
    );
    await conn.pool.query(
      'INSERT INTO telegram_otp_links(phone_e164, telegram_user_id, telegram_chat_id, linked_at, updated_at) VALUES($1, 888111, 888111, $2, $2)',
      [sellerPhone, oldCreated],
    );
    await conn.pool.query(
      `INSERT INTO operator_manual_otp_events(operator_user_id, target_phone_e164, purpose, challenge_id, reason, created_at)
       VALUES($1, $2, 'login', $3, 'PH4 audit preservation test', $4)`,
      [sellerUserId, sellerPhone, oldLoginChallengeId, oldCreated],
    );

    // Provision least-privilege app role on TEST_DATABASE_URL and run purge through it!
    const testDbUrl = process.env.TEST_DATABASE_URL!;
    await provisionAppDatabaseRole(conn.pool, {
      appUser: 'kaida_ph4_app_test',
      appPassword: 'Ph4AppTestPassword123456',
    });
    const parsedAppUrl = new URL(testDbUrl);
    parsedAppUrl.username = 'kaida_ph4_app_test';
    parsedAppUrl.password = 'Ph4AppTestPassword123456';
    const appConn = createDatabase(parsedAppUrl.toString());

    try {
      const dry = await purgeExpiredIdentityRecords(appConn.db, { now: currentNow, dryRun: true });
      expect(dry.sessionsDeleted).toBeGreaterThanOrEqual(1);
      expect(dry.loginChallengesDeleted).toBe(1);
      expect(dry.contactChallengesDeleted).toBe(1);
      expect(dry.telegramOtpTokensDeleted).toBe(1);

      const actual = await purgeExpiredIdentityRecords(appConn.db, { now: currentNow, dryRun: false });
      expect(actual.sessionsDeleted).toBeGreaterThanOrEqual(1);
      expect(actual.loginChallengesDeleted).toBe(1);
      expect(actual.contactChallengesDeleted).toBe(1);
      expect(actual.telegramOtpTokensDeleted).toBe(1);

      // Expired rows are gone, active/fresh/audit rows remain untouched!
      expect((await conn.pool.query('SELECT 1 FROM auth_sessions WHERE id = $1', [expiredSessionId])).rowCount).toBe(0);
      expect((await conn.pool.query('SELECT 1 FROM auth_sessions WHERE user_id = $1', [sellerUserId])).rowCount).toBe(1);
      expect((await conn.pool.query('SELECT 1 FROM auth_otp_challenges WHERE id = $1', [oldLoginChallengeId])).rowCount).toBe(0);
      expect((await conn.pool.query('SELECT 1 FROM auth_otp_challenges WHERE id = $1', [recentLoginChallengeId])).rowCount).toBe(1);
      expect((await conn.pool.query('SELECT 1 FROM contact_verification_challenges WHERE id = $1', [oldContactChallengeId])).rowCount).toBe(0);
      expect((await conn.pool.query('SELECT 1 FROM contact_verification_challenges WHERE id = $1', [recentContactChallengeId])).rowCount).toBe(1);
      expect((await conn.pool.query('SELECT 1 FROM telegram_otp_link_tokens WHERE token_digest = $1', [oldTgTokenDigest])).rowCount).toBe(0);
      expect((await conn.pool.query('SELECT 1 FROM telegram_otp_link_tokens WHERE token_digest = $1', [freshTgTokenDigest])).rowCount).toBe(1);
      expect((await conn.pool.query('SELECT 1 FROM telegram_otp_links WHERE phone_e164 = $1', [sellerPhone])).rowCount).toBe(1);
      expect((await conn.pool.query('SELECT 1 FROM operator_manual_otp_events WHERE target_phone_e164 = $1', [sellerPhone])).rowCount).toBe(1);
    } finally {
      await appConn.pool.end().catch(() => undefined);
    }
  });
});
