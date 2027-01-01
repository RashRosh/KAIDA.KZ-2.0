import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as channelsGet } from '../../src/app/api/auth/otp/channels/route';
import { POST as otpRequestPost } from '../../src/app/api/auth/otp/request/route';
import { POST as webhookPost } from '../../src/app/api/integrations/telegram/webhook/route';
import { POST as pointContactCodesPost } from '../../src/app/api/seller/points/contact-codes/route';
import { purgeExpiredIdentityRecords } from '../../src/modules/identity/application/purge-expired-identity';
import { requestOtp } from '../../src/modules/identity/application/request-otp';
import { verifyOtp } from '../../src/modules/identity/application/verify-otp';
import { parseIdentityConfig } from '../../src/modules/identity/config/identity.config';
import { createAutoCallSmsOtpDelivery } from '../../src/modules/identity/delivery/autocall-sms-otp-delivery';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { confirmPointContactCode, requestPointContactCode } from '../../src/modules/locations/details/point-details.application';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import {
  createAutoCallSmsStubState,
  handleAutoCallSmsStubRequest,
  type AutoCallSmsStubState,
} from '../support/autocall-sms-stub';
import {
  createTelegramBotStubState,
  handleTelegramStubRequest,
  type TelegramBotStubState,
} from '../support/telegram-bot-stub';
import { connectTestDatabase, testDatabaseUrl } from './database';

const IDENTITY_SECRET_HEX = '3333333333333333333333333333333333333333333333333333333333333333';
const AUTOCALL_TOKEN = 'ac_integration_stub_token_0123456789';
const BOT_TOKEN = '123456789:AAH_sms_integration_tg_token_0000';
const BOT_USERNAME = 'astap_sms_it_bot';
const WEBHOOK_SECRET = 'sms_integration_webhook_secret_0123456789';

const PHONES = {
  buyer: '+77000946101',
  seller: '+77000946102',
  pointExtra: '+77000946103',
  tgFallback: '+77000946104',
  capBase: '+770009461',
};

const identityConfig = parseIdentityConfig({
  IDENTITY_OTP_HMAC_SECRET_HEX: IDENTITY_SECRET_HEX,
  IDENTITY_COOKIE_SECURE: 'false',
  IDENTITY_OTP_TTL_SECONDS: '300',
  IDENTITY_SESSION_TTL_SECONDS: '86400',
});

let testDb: Awaited<ReturnType<typeof connectTestDatabase>>;
let resolvedTestDbUrl: string;
let smsServer: Server;
let smsPort: number;
let smsStub: AutoCallSmsStubState;
let tgServer: Server;
let tgPort: number;
let tgStub: TelegramBotStubState;

const createdDispatchIds: string[] = [];

async function cleanup() {
  const allPhones = [
    PHONES.buyer,
    PHONES.seller,
    PHONES.pointExtra,
    PHONES.tgFallback,
    ...Array.from({ length: 70 }, (_, i) => `${PHONES.capBase}${String(10 + i).padStart(2, '0')}`),
  ];
  await testDb.pool.query('DELETE FROM auth_otp_sms_budget_counters');
  await testDb.pool.query('DELETE FROM auth_otp_sms_dispatches WHERE challenge_id = ANY($1::uuid[])', [createdDispatchIds]);
  await testDb.pool.query("DELETE FROM auth_otp_sms_dispatches WHERE day_utc LIKE '2099-%' OR day_utc IN ('2026-11-15', '2026-12-20')");
  await testDb.pool.query('DELETE FROM auth_otp_sms_dispatches WHERE challenge_id IN (SELECT id FROM auth_otp_challenges WHERE phone_e164 = ANY($1))', [allPhones]);
  await testDb.pool.query('DELETE FROM auth_otp_sms_dispatches WHERE challenge_id IN (SELECT id FROM contact_verification_challenges WHERE phone_e164 = ANY($1))', [allPhones]);
  createdDispatchIds.length = 0;

  await testDb.pool.query('DELETE FROM telegram_otp_link_tokens WHERE phone_e164 = ANY($1)', [allPhones]);
  await testDb.pool.query('DELETE FROM telegram_otp_links WHERE phone_e164 = ANY($1)', [allPhones]);
  await testDb.pool.query('DELETE FROM contact_verification_challenges WHERE phone_e164 = ANY($1)', [allPhones]);
  await testDb.pool.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
  )`, [allPhones]);
  await testDb.pool.query(`DELETE FROM locations WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
  )`, [allPhones]);
  await testDb.pool.query('DELETE FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))', [allPhones]);
  await testDb.pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))', [allPhones]);
  await testDb.pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164 = ANY($1)', [allPhones]);
  await testDb.pool.query('DELETE FROM users WHERE phone_e164 = ANY($1)', [allPhones]);
}

function listenStub(handler: (req: Request) => Promise<Response>): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const init: RequestInit = { method: req.method, headers };
      if (req.method !== 'GET' && req.method !== 'HEAD') init.body = Buffer.concat(chunks);
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const response = await handler(new Request(`http://127.0.0.1:${port}${req.url}`, init));
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'application/json' });
      res.end(Buffer.from(await response.arrayBuffer()));
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: typeof address === 'object' && address ? address.port : 0 });
    });
  });
}

beforeAll(async () => {
  resolvedTestDbUrl = testDatabaseUrl();
  testDb = await connectTestDatabase();
  smsStub = createAutoCallSmsStubState(AUTOCALL_TOKEN);
  tgStub = createTelegramBotStubState(BOT_TOKEN);
  const startedSms = await listenStub((req) => handleAutoCallSmsStubRequest(req, smsStub));
  smsServer = startedSms.server;
  smsPort = startedSms.port;
  const startedTg = await listenStub((req) => handleTelegramStubRequest(req, tgStub));
  tgServer = startedTg.server;
  tgPort = startedTg.port;
});

afterAll(async () => {
  await cleanup();
  await new Promise<void>((resolve) => smsServer.close(() => resolve()));
  await new Promise<void>((resolve) => tgServer.close(() => resolve()));
  await testDb.pool.end();
});

beforeEach(async () => {
  smsStub.requests.length = 0;
  smsStub.nextResponse = null;
  tgStub.messages.length = 0;
  tgStub.blockedChatIds.clear();
  await cleanup();
});

describe('AutoCall.kz SMS OTP integration (PG18 + loopback mock)', () => {
  it('completes login and point_contact verification via SMS while ASTAP verifies HMAC, single-use, and expiry', async () => {
    const savedEnv = { ...process.env };
    try {
      process.env.IDENTITY_OTP_HMAC_SECRET_HEX = IDENTITY_SECRET_HEX;
      process.env.IDENTITY_COOKIE_SECURE = 'false';

      let now = new Date('2099-01-10T10:00:00Z');
      const clock = () => now;
      const delivery = createAutoCallSmsOtpDelivery(
        {
          apiToken: AUTOCALL_TOKEN,
          apiBaseUrl: new URL(`http://127.0.0.1:${smsPort}/api/v1`),
          brand: 'ASTAP',
          dailyCap: 10,
          totalCap: 60,
          timeoutMs: 5000,
        },
        { database: testDb.db, clock },
      );

      // 1. Buyer login via SMS.
      const issued = await requestOtp(
        { phone: PHONES.buyer, locale: 'kk' },
        { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery },
      );
      createdDispatchIds.push(issued.challenge.id);
      expect(issued.delivery).toEqual({ mode: 'sms', status: 'sent' });
      expect(smsStub.requests).toHaveLength(1);
      expect(smsStub.requests[0]).toMatchObject({
        url: '/api/v1/otp/sms',
        number: PHONES.buyer,
        language: 'kk',
        ttl: 300,
        brand: 'ASTAP',
        customId: `astap-login-${issued.challenge.id}`,
        idempotencyKey: `astap-otp-${issued.challenge.id}`,
      });

      const dispatchRow = (await testDb.pool.query(
        'SELECT challenge_id, day_utc, purpose, status, completed_at FROM auth_otp_sms_dispatches WHERE challenge_id = $1',
        [issued.challenge.id],
      )).rows[0];
      expect(dispatchRow).toMatchObject({
        challenge_id: issued.challenge.id,
        day_utc: '2099-01-10',
        purpose: 'login',
        status: 'sent',
      });
      expect(dispatchRow.completed_at).toBeInstanceOf(Date);

      const budgetRow = (await testDb.pool.query(
        "SELECT scope, total_attempts FROM auth_otp_sms_budget_counters WHERE scope = 'global'",
      )).rows[0];
      expect(budgetRow).toEqual({ scope: 'global', total_attempts: 1 });

      // Wrong code fails; right code succeeds once; second use fails (single-use).
      await expect(verifyOtp(
        { challengeId: issued.challenge.id, code: '000000' },
        { database: testDb.db, clock, config: identityConfig },
      )).rejects.toMatchObject({ code: 'INVALID_OTP', status: 401 });

      const code = smsStub.requests[0]!.code;
      const verified = await verifyOtp(
        { challengeId: issued.challenge.id, code },
        { database: testDb.db, clock, config: identityConfig },
      );
      expect(verified.user.phoneE164).toBe(PHONES.buyer);

      await expect(verifyOtp(
        { challengeId: issued.challenge.id, code },
        { database: testDb.db, clock, config: identityConfig },
      )).rejects.toMatchObject({ code: 'OTP_NOT_ACTIVE', status: 409 });

      // 2. Seller point_contact verification via SMS.
      const sellerSetup = await setupSeller(
        verified.user.id,
        {
          seller: { displayName: 'SMS Тест Продавец' },
          location: { name: 'Точка SMS', type: 'shop', addressText: 'ул. Абая 5' },
        },
        { database: testDb.db },
      );
      await testDb.pool.query(
        'UPDATE locations SET phone_e164 = $1 WHERE id = $2',
        [PHONES.pointExtra, sellerSetup.locations[0]!.id],
      );

      const pointOtp = await requestPointContactCode(verified.user.id, PHONES.pointExtra, {
        database: testDb.db,
        clock,
        delivery,
        locale: 'ru',
      });
      createdDispatchIds.push(pointOtp.challenge.id);
      expect(pointOtp.delivery).toEqual({ mode: 'sms', status: 'sent' });
      expect(smsStub.requests).toHaveLength(2);
      expect(smsStub.requests[1]!.customId).toBe(`astap-point-${pointOtp.challenge.id}`);

      const confirmed = await confirmPointContactCode(
        verified.user.id,
        { challengeId: pointOtp.challenge.id, code: smsStub.requests[1]!.code },
        { database: testDb.db, clock },
      );
      expect(confirmed.phoneE164).toBe(PHONES.pointExtra);

      // 3. Expired challenge cannot verify.
      now = new Date(now.getTime() + 65_000);
      const expiring = await requestOtp(
        { phone: PHONES.buyer, locale: 'ru' },
        { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery },
      );
      createdDispatchIds.push(expiring.challenge.id);
      const expiringCode = smsStub.requests.at(-1)!.code;
      now = new Date(now.getTime() + 305_000);
      await expect(verifyOtp(
        { challengeId: expiring.challenge.id, code: expiringCode },
        { database: testDb.db, clock, config: identityConfig },
      )).rejects.toMatchObject({ code: 'OTP_EXPIRED', status: 410 });
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) delete process.env[key];
      }
      Object.assign(process.env, savedEnv);
    }
  });

  it('enforces per-challenge idempotency, concurrent daily cap (10), conservative failed/pending/503 counting, and day-rollover cumulative total cap (60)', async () => {
    const baseDay = new Date('2099-02-01T10:00:00Z');

    // 1. Per-challenge idempotency: second deliver for same challengeId sends 0 HTTP requests and does NOT increment total_attempts.
    const idempotentDelivery = createAutoCallSmsOtpDelivery(
      {
        apiToken: AUTOCALL_TOKEN,
        apiBaseUrl: new URL(`http://127.0.0.1:${smsPort}/api/v1`),
        dailyCap: 10,
        totalCap: 60,
        timeoutMs: 5000,
      },
      { database: testDb.db, clock: () => baseDay },
    );
    const sameChallengeId = randomUUID();
    createdDispatchIds.push(sameChallengeId);
    await expect(idempotentDelivery.deliver({
      challengeId: sameChallengeId,
      phoneE164: PHONES.buyer,
      code: '123456',
      expiresAt: new Date(baseDay.getTime() + 300_000),
      purpose: 'login',
      locale: 'ru',
    })).resolves.toEqual({ mode: 'sms', status: 'sent' });
    await expect(idempotentDelivery.deliver({
      challengeId: sameChallengeId,
      phoneE164: PHONES.buyer,
      code: '123456',
      expiresAt: new Date(baseDay.getTime() + 300_000),
      purpose: 'login',
      locale: 'ru',
    })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE', status: 503 });
    expect(smsStub.requests).toHaveLength(1);
    expect((await testDb.pool.query("SELECT total_attempts FROM auth_otp_sms_budget_counters WHERE scope = 'global'")).rows[0].total_attempts).toBe(1);

    // 2. Concurrent parallel race against dailyCap=10 on Day 1 (already 1 used -> strictly 9 more allowed out of 15 concurrent!).
    smsStub.requests.length = 0;
    const day1Parallel = Array.from({ length: 15 }, () => randomUUID());
    createdDispatchIds.push(...day1Parallel);
    const day1Outcomes = await Promise.allSettled(
      day1Parallel.map((id, i) => idempotentDelivery.deliver({
        challengeId: id,
        phoneE164: `${PHONES.capBase}${String(10 + i).padStart(2, '0')}`,
        code: '654321',
        expiresAt: new Date(baseDay.getTime() + 300_000),
        purpose: 'login',
        locale: 'ru',
      })),
    );
    expect(day1Outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(9);
    expect(day1Outcomes.filter(
      (o) => o.status === 'rejected' && (o.reason as { code?: string })?.code === 'SMS_DAILY_CAP_REACHED',
    )).toHaveLength(6);
    expect(smsStub.requests).toHaveLength(9);
    expect((await testDb.pool.query("SELECT total_attempts FROM auth_otp_sms_budget_counters WHERE scope = 'global'")).rows[0].total_attempts).toBe(10);

    // 3. Day rollover + conservative counting of failed (402/422), 503, and 201 pending responses across Days 2..6 up to cumulative totalCap=60!
    // On Day 2, inject 402 (failed), 422 (failed), 503 (ambiguous_timeout), and 201 pending (ambiguous_timeout), plus 6 sent -> all 10 count toward BOTH dailyCap=10 and totalCap=60!
    smsStub.requests.length = 0;
    const day2 = new Date('2099-02-02T10:00:00Z');
    const day2Delivery = createAutoCallSmsOtpDelivery(
      {
        apiToken: AUTOCALL_TOKEN,
        apiBaseUrl: new URL(`http://127.0.0.1:${smsPort}/api/v1`),
        dailyCap: 10,
        totalCap: 60,
        timeoutMs: 5000,
      },
      { database: testDb.db, clock: () => day2 },
    );

    const failureOverrides = [
      { status: 402, body: { error: 'insufficient_balance', message: 'Low funds' }, expectedDb: 'failed' },
      { status: 422, body: { error: 'invalid_number', message: 'Bad phone' }, expectedDb: 'failed' },
      { status: 503, body: { message: 'Upstream down' }, expectedDb: 'ambiguous_timeout' },
      { status: 201, body: { id: 999, channel: 'sms', status: 'pending' }, expectedDb: 'ambiguous_timeout' },
    ] as const;

    for (const item of failureOverrides) {
      smsStub.nextResponse = { status: item.status, body: item.body };
      const cid = randomUUID();
      createdDispatchIds.push(cid);
      await expect(day2Delivery.deliver({
        challengeId: cid,
        phoneE164: PHONES.buyer,
        code: '111222',
        expiresAt: new Date(day2.getTime() + 300_000),
      })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE', status: 503 });
      const row = (await testDb.pool.query('SELECT status FROM auth_otp_sms_dispatches WHERE challenge_id = $1', [cid])).rows[0];
      expect(row.status).toBe(item.expectedDb);
    }

    // 6 remaining slots on Day 2 succeed; 7th hits dailyCap=10 (proving the 4 failed/ambiguous rows counted conservatively!).
    for (let i = 0; i < 6; i++) {
      const cid = randomUUID();
      createdDispatchIds.push(cid);
      await expect(day2Delivery.deliver({
        challengeId: cid,
        phoneE164: PHONES.buyer,
        code: '222333',
        expiresAt: new Date(day2.getTime() + 300_000),
      })).resolves.toEqual({ mode: 'sms', status: 'sent' });
    }
    const day2Overflow = randomUUID();
    createdDispatchIds.push(day2Overflow);
    await expect(day2Delivery.deliver({
      challengeId: day2Overflow,
      phoneE164: PHONES.buyer,
      code: '222333',
      expiresAt: new Date(day2.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'SMS_DAILY_CAP_REACHED', status: 503 });
    expect(smsStub.requests).toHaveLength(10);
    expect((await testDb.pool.query("SELECT total_attempts FROM auth_otp_sms_budget_counters WHERE scope = 'global'")).rows[0].total_attempts).toBe(20);

    // Simulate Days 3..6 reaching total_attempts=57, then fire 8 concurrent requests on Day 7 against totalCap=60 -> strictly 3 succeed and 5 get SMS_TOTAL_CAP_REACHED!
    await testDb.pool.query("UPDATE auth_otp_sms_budget_counters SET total_attempts = 57 WHERE scope = 'global'");
    smsStub.requests.length = 0;
    const day7 = new Date('2099-02-07T10:00:00Z');
    const day7Delivery = createAutoCallSmsOtpDelivery(
      {
        apiToken: AUTOCALL_TOKEN,
        apiBaseUrl: new URL(`http://127.0.0.1:${smsPort}/api/v1`),
        dailyCap: 10,
        totalCap: 60,
        timeoutMs: 5000,
      },
      { database: testDb.db, clock: () => day7 },
    );
    const day7Parallel = Array.from({ length: 8 }, () => randomUUID());
    createdDispatchIds.push(...day7Parallel);
    const day7Outcomes = await Promise.allSettled(
      day7Parallel.map((id, i) => day7Delivery.deliver({
        challengeId: id,
        phoneE164: `${PHONES.capBase}${String(30 + i).padStart(2, '0')}`,
        code: '777888',
        expiresAt: new Date(day7.getTime() + 300_000),
      })),
    );
    expect(day7Outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(3);
    expect(day7Outcomes.filter(
      (o) => o.status === 'rejected' && (o.reason as { code?: string })?.code === 'SMS_TOTAL_CAP_REACHED',
    )).toHaveLength(5);
    expect(smsStub.requests).toHaveLength(3);
    expect((await testDb.pool.query("SELECT total_attempts FROM auth_otp_sms_budget_counters WHERE scope = 'global'")).rows[0].total_attempts).toBe(60);
  });

  it('enforces explicit channel selection on HTTP routes, strict loopback opt-in, zero auto-fallback on 402, and keeps Telegram webhook working in sms mode', async () => {
    const savedEnv = { ...process.env };
    try {
      process.env.DATABASE_URL = resolvedTestDbUrl;
      process.env.IDENTITY_OTP_HMAC_SECRET_HEX = IDENTITY_SECRET_HEX;
      process.env.IDENTITY_COOKIE_SECURE = 'false';
      process.env.OTP_DELIVERY_MODE = 'sms_telegram';
      process.env.AUTOCALL_API_TOKEN = AUTOCALL_TOKEN;
      process.env.AUTOCALL_API_BASE_URL = `http://127.0.0.1:${smsPort}/api/v1`;
      process.env.AUTOCALL_ALLOW_LOOPBACK_MOCK = '1';
      process.env.AUTOCALL_SMS_DAILY_CAP = '10';
      process.env.AUTOCALL_SMS_TOTAL_CAP = '60';
      process.env.AUTOCALL_SMS_TIMEOUT_MS = '5000';
      process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
      process.env.TELEGRAM_BOT_USERNAME = BOT_USERNAME;
      process.env.TELEGRAM_BOT_WEBHOOK_SECRET = WEBHOOK_SECRET;
      process.env.TELEGRAM_API_BASE_URL = `http://127.0.0.1:${tgPort}`;
      process.env.IDENTITY_OTP_SOURCE_PROTECTION = 'off';

      // 1. Capabilities endpoint reports primary=sms, fallback=telegram with zero secrets.
      const capRes = await channelsGet();
      expect(capRes.status).toBe(200);
      const capBody = await capRes.json();
      expect(capBody).toEqual({ primary: 'sms', fallback: 'telegram' });
      expect(JSON.stringify(capBody)).not.toContain(AUTOCALL_TOKEN);
      expect(JSON.stringify(capBody)).not.toContain(BOT_TOKEN);

      // Without AUTOCALL_ALLOW_LOOPBACK_MOCK=1, loopback URL fails closed with 503!
      process.env.AUTOCALL_ALLOW_LOOPBACK_MOCK = '0';
      expect((await channelsGet()).status).toBe(503);
      process.env.AUTOCALL_ALLOW_LOOPBACK_MOCK = '1';

      // 2. Default POST /api/auth/otp/request sends ONLY SMS (0 Telegram calls).
      const smsRes = await otpRequestPost(new NextRequest('http://127.0.0.1:3100/api/auth/otp/request', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://127.0.0.1:3100',
          host: '127.0.0.1:3100',
        },
        body: JSON.stringify({ phone: PHONES.buyer }),
      }));
      expect(smsRes.status).toBe(201);
      const smsBody = await smsRes.json() as { challenge: { id: string }; delivery: { mode: string; status: string } };
      createdDispatchIds.push(smsBody.challenge.id);
      expect(smsBody.delivery).toEqual({ mode: 'sms', status: 'sent' });
      expect(smsStub.requests).toHaveLength(1);
      expect(tgStub.messages).toHaveLength(0);

      // 3. Explicit channel='telegram' sends ONLY Telegram (0 new SMS calls).
      const tgRes = await otpRequestPost(new NextRequest('http://127.0.0.1:3100/api/auth/otp/request', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://127.0.0.1:3100',
          host: '127.0.0.1:3100',
        },
        body: JSON.stringify({ phone: PHONES.tgFallback, channel: 'telegram' }),
      }));
      expect(tgRes.status).toBe(201);
      const tgBody = await tgRes.json() as { delivery: { mode: string; status: string; botUsername: string } };
      expect(tgBody.delivery.mode).toBe('telegram');
      expect(tgBody.delivery.status).toBe('link_required');
      expect(smsStub.requests).toHaveLength(1);

      // 4. AutoCall 402 insufficient_balance -> 503 AUTH_UNAVAILABLE and ZERO automatic Telegram fallback!
      smsStub.nextResponse = { status: 402, body: { error: 'insufficient_balance', message: 'No funds' } };
      const failedRes = await otpRequestPost(new NextRequest('http://127.0.0.1:3100/api/auth/otp/request', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://127.0.0.1:3100',
          host: '127.0.0.1:3100',
        },
        body: JSON.stringify({ phone: PHONES.seller }),
      }));
      expect(failedRes.status).toBe(503);
      const failedBody = await failedRes.json() as { error: { code: string } };
      expect(failedBody.error.code).toBe('AUTH_UNAVAILABLE');
      const tgTokensForSeller = (await testDb.pool.query(
        'SELECT count(*)::int AS n FROM telegram_otp_link_tokens WHERE phone_e164 = $1',
        [PHONES.seller],
      )).rows[0].n;
      expect(tgTokensForSeller).toBe(0);

      // 5. Point contact code route supports default SMS cleanly.
      const loginVerified = await verifyOtp(
        { challengeId: smsBody.challenge.id, code: smsStub.requests[0]!.code },
        { database: testDb.db, config: identityConfig },
      );
      const sellerSetup = await setupSeller(
        loginVerified.user.id,
        {
          seller: { displayName: 'Route SMS Seller' },
          location: { name: 'Точка Route', type: 'shop', addressText: 'ул. Достык 1' },
        },
        { database: testDb.db },
      );
      await testDb.pool.query(
        'UPDATE locations SET phone_e164 = $1 WHERE id = $2',
        [PHONES.pointExtra, sellerSetup.locations[0]!.id],
      );
      const pointRes = await pointContactCodesPost(new NextRequest('http://127.0.0.1:3100/api/seller/points/contact-codes', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://127.0.0.1:3100',
          host: '127.0.0.1:3100',
          cookie: `${SESSION_COOKIE_NAME}=${loginVerified.sessionToken}`,
        },
        body: JSON.stringify({ phone: PHONES.pointExtra }),
      }));
      expect(pointRes.status).toBe(201);
      const pointBody = await pointRes.json() as { challenge: { id: string }; delivery: { mode: string; status: string } };
      createdDispatchIds.push(pointBody.challenge.id);
      expect(pointBody.delivery).toEqual({ mode: 'sms', status: 'sent' });

      // 6. Switching OTP_DELIVERY_MODE to sms-only still keeps Telegram webhook active for Seller Telegram contact linking!
      process.env.OTP_DELIVERY_MODE = 'sms';
      const webhookRes = await webhookPost(new NextRequest('http://127.0.0.1:3100/api/integrations/telegram/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
        body: JSON.stringify({ update_id: 9001 }),
      }));
      expect(webhookRes.status).toBe(200);
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) delete process.env[key];
      }
      Object.assign(process.env, savedEnv);
    }
  });

  it('supports idempotent re-execution of 0046_sms_otp_guard.sql and preserves auth_otp_sms_budget_counters across >30d retention purge', async () => {
    const migrationSql = readFileSync(
      join(process.cwd(), 'drizzle', 'migrations', '0046_sms_otp_guard.sql'),
      'utf8',
    );
    const statements = migrationSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await testDb.pool.query(stmt);
    }

    const oldId = randomUUID();
    const recentId = randomUUID();
    createdDispatchIds.push(oldId, recentId);
    const now = new Date('2026-12-20T12:00:00Z');
    const oldDate = new Date(now.getTime() - 35 * 86_400_000);
    const recentDate = new Date(now.getTime() - 2 * 3_600_000);

    await testDb.pool.query(
      'INSERT INTO auth_otp_sms_dispatches (challenge_id, day_utc, purpose, status, created_at, completed_at) VALUES ($1, $2, $3, $4, $5, $5), ($6, $7, $3, $4, $8, $8)',
      [oldId, '2026-11-15', 'login', 'sent', oldDate, recentId, '2026-12-20', recentDate],
    );
    await testDb.pool.query(
      "INSERT INTO auth_otp_sms_budget_counters (scope, total_attempts, updated_at) VALUES ('global', 60, $1)",
      [oldDate],
    );

    const dry = await purgeExpiredIdentityRecords(testDb.db, { now, dryRun: true });
    expect(dry.smsDispatchesDeleted).toBeGreaterThanOrEqual(1);

    const purged = await purgeExpiredIdentityRecords(testDb.db, { now, dryRun: false });
    expect(purged.smsDispatchesDeleted).toBeGreaterThanOrEqual(1);

    const remaining = (await testDb.pool.query(
      'SELECT challenge_id FROM auth_otp_sms_dispatches WHERE challenge_id = ANY($1::uuid[])',
      [[oldId, recentId]],
    )).rows;
    expect(remaining.map((r) => r.challenge_id)).toEqual([recentId]);

    // Durable cumulative budget counter MUST survive >30d purge intact and continue blocking at totalCap=60!
    const counter = (await testDb.pool.query(
      "SELECT total_attempts FROM auth_otp_sms_budget_counters WHERE scope = 'global'",
    )).rows[0];
    expect(counter.total_attempts).toBe(60);

    const blockedAfterPurge = createAutoCallSmsOtpDelivery(
      {
        apiToken: AUTOCALL_TOKEN,
        apiBaseUrl: new URL(`http://127.0.0.1:${smsPort}/api/v1`),
        dailyCap: 10,
        totalCap: 60,
        timeoutMs: 5000,
      },
      { database: testDb.db, clock: () => now },
    );
    const blockedId = randomUUID();
    createdDispatchIds.push(blockedId);
    await expect(blockedAfterPurge.deliver({
      challengeId: blockedId,
      phoneE164: PHONES.buyer,
      code: '999000',
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'SMS_TOTAL_CAP_REACHED', status: 503 });
    expect(smsStub.requests).toHaveLength(0);
  });
});
