import { describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../src/modules/identity/contracts/auth.contract';
import {
  createAutoCallSmsOtpDelivery,
  type AutoCallSmsDeliveryConfig,
} from '../../src/modules/identity/delivery/autocall-sms-otp-delivery';
import {
  DEFAULT_AUTOCALL_SMS_DAILY_CAP,
  DEFAULT_AUTOCALL_SMS_TOTAL_CAP,
  readOtpChannelsCapabilities,
  readOtpDeliveryConfig,
  readTelegramBotRuntimeConfig,
  resolveOtpDelivery,
  validateAutoCallApiBaseUrl,
  validateAutoCallSmsConfig,
} from '../../src/modules/identity/delivery/otp-delivery.config';
import type {
  SmsOtpDispatchStatus,
  SmsOtpFinalDispatchStatus,
  SmsOtpGuardStore,
} from '../../src/modules/identity/delivery/sms-otp-guard.repository';
import { resolveTelegramContactBot } from '../../src/modules/sellers/telegram-contact/telegram-contact.application';

const TEST_TOKEN = 'ac_test_secret_token_9876543210';
const TEST_PHONE = '+77012345678';
const TEST_CODE = '482910';
const CHALLENGE_1 = '10000000-0000-4000-8000-000000000001';
const CHALLENGE_2 = '10000000-0000-4000-8000-000000000002';
const CHALLENGE_3 = '10000000-0000-4000-8000-000000000003';

const BASE_CONFIG: AutoCallSmsDeliveryConfig = {
  apiToken: TEST_TOKEN,
  apiBaseUrl: new URL('http://127.0.0.1:3999/api/v1'),
  dailyCap: 10,
  totalCap: 60,
  timeoutMs: 8000,
};

function createInMemoryGuardStore() {
  const rows = new Map<string, { dayUtc: string; status: SmsOtpDispatchStatus }>();
  let totalAttempts = 0;

  const store: SmsOtpGuardStore = {
    async reserve({ challengeId, dayUtc, dailyCap, totalCap }) {
      if (rows.has(challengeId)) {
        return { ok: false, reason: 'duplicate_challenge' };
      }
      // Conservative counting: EVERY reserved attempt on dayUtc counts (pending, sent, failed, ambiguous_timeout).
      let dailyCount = 0;
      for (const row of rows.values()) {
        if (row.dayUtc === dayUtc) dailyCount++;
      }
      if (dailyCount >= dailyCap) {
        return { ok: false, reason: 'daily_cap_reached' };
      }
      if (totalAttempts >= totalCap) {
        return { ok: false, reason: 'total_cap_reached' };
      }
      rows.set(challengeId, { dayUtc, status: 'pending' });
      totalAttempts += 1;
      return { ok: true };
    },
    async finalize({ challengeId, status }: { challengeId: string; status: SmsOtpFinalDispatchStatus; completedAt: Date }) {
      const existing = rows.get(challengeId);
      if (existing && existing.status === 'pending') {
        existing.status = status;
      }
    },
  };
  return {
    store,
    rows,
    getTotalAttempts: () => totalAttempts,
  };
}

function createSilentLogger() {
  const entries: string[] = [];
  const logger = {
    warn: (msg: string) => { entries.push(String(msg)); },
    error: (msg: string) => { entries.push(String(msg)); },
  };
  return { logger, entries };
}

describe('AutoCall.kz SMS OTP transport adapter', () => {
  it('formats POST /otp/sms strictly per OpenAPI (Bearer, Idempotency-Key, redirect:error, clamped ttl, opaque custom_id, optional brand, no callback_url)', async () => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger } = createSilentLogger();
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return Response.json(
        { id: 777, channel: 'sms', number: TEST_PHONE, code: TEST_CODE, cost: 18, status: 'sent' },
        { status: 201 },
      );
    });

    const delivery = createAutoCallSmsOtpDelivery(
      { ...BASE_CONFIG, brand: 'ASTAP' },
      { guardStore: guard.store, clock: () => now, fetchImpl, logger },
    );

    const receipt = await delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 420_000), // > 300s -> clamped to 300
      purpose: 'login',
      locale: 'kk',
    });

    expect(receipt).toEqual({ mode: 'sms', status: 'sent' });
    expect('code' in receipt).toBe(false);
    expect('cost' in receipt).toBe(false);
    expect('number' in receipt).toBe(false);
    expect(guard.rows.get(CHALLENGE_1)?.status).toBe('sent');
    expect(guard.getTotalAttempts()).toBe(1);

    expect(capturedUrl).toBe('http://127.0.0.1:3999/api/v1/otp/sms');
    expect(capturedInit?.method).toBe('POST');
    expect(capturedInit?.redirect).toBe('error');
    expect(capturedInit?.signal).toBeDefined();

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TEST_TOKEN}`);
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Accept).toBe('application/json');
    expect(headers['Idempotency-Key']).toBe(`astap-otp-${CHALLENGE_1}`);

    const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
    expect(body).toEqual({
      number: TEST_PHONE,
      code: TEST_CODE,
      language: 'kk',
      ttl: 300,
      custom_id: `astap-login-${CHALLENGE_1}`,
      brand: 'ASTAP',
    });
    expect(String(body.custom_id).length).toBeLessThanOrEqual(64);
    expect(String(body.custom_id)).not.toContain(TEST_PHONE);
    expect('callback_url' in body).toBe(false);
  });

  it('accepts 200/201 with delivered status, omits brand when unset, uses point_contact custom_id, and clamps ttl', async () => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger } = createSilentLogger();
    let capturedBody: Record<string, unknown> = {};

    const fetchImpl: typeof fetch = vi.fn(async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ id: 778, channel: 'sms', status: 'delivered' }, { status: 200 });
    });

    const delivery = createAutoCallSmsOtpDelivery(BASE_CONFIG, {
      guardStore: guard.store,
      clock: () => now,
      fetchImpl,
      logger,
    });

    const receipt = await delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 145_900), // floor -> 145s
      purpose: 'point_contact',
      locale: 'ru',
    });

    expect(receipt).toEqual({ mode: 'sms', status: 'sent' });
    expect(guard.rows.get(CHALLENGE_1)?.status).toBe('sent');
    expect(capturedBody).toEqual({
      number: TEST_PHONE,
      code: TEST_CODE,
      language: 'ru',
      ttl: 145,
      custom_id: `astap-point-${CHALLENGE_1}`,
    });
    expect('brand' in capturedBody).toBe(false);
  });

  it.each([
    ['201 pending status', { id: 101, channel: 'sms', status: 'pending' }],
    ['201 failed status', { id: 102, channel: 'sms', status: 'failed' }],
    ['201 expired status', { id: 103, channel: 'sms', status: 'expired' }],
    ['201 read status', { id: 104, channel: 'sms', status: 'read' }],
    ['201 verified status', { id: 105, channel: 'sms', status: 'verified' }],
    ['201 unknown status', { id: 106, channel: 'sms', status: 'queued_unknown' }],
    ['201 missing status', { id: 107, channel: 'sms' }],
    ['201 wrong channel', { id: 108, channel: 'whatsapp', status: 'sent' }],
    ['201 missing numeric id', { channel: 'sms', status: 'sent' }],
    ['201 string id', { id: '109', channel: 'sms', status: 'sent' }],
    ['201 invalid JSON body', 'not-json'],
  ] as const)('fails closed as ambiguous_timeout and counts toward budget on unconfirmed 2xx (%s)', async (_label, body) => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger } = createSilentLogger();
    const fetchImpl: typeof fetch = vi.fn(async () => (
      typeof body === 'string'
        ? new Response(body, { status: 201, headers: { 'content-type': 'text/plain' } })
        : Response.json(body, { status: 201 })
    ));

    const delivery = createAutoCallSmsOtpDelivery(
      { ...BASE_CONFIG, dailyCap: 1, totalCap: 1 },
      { guardStore: guard.store, clock: () => now, fetchImpl, logger },
    );

    await expect(delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE', status: 503 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(guard.rows.get(CHALLENGE_1)?.status).toBe('ambiguous_timeout');
    expect(guard.getTotalAttempts()).toBe(1);

    // Budget cap is now exhausted -> second attempt blocked before HTTP!
    await expect(delivery.deliver({
      challengeId: CHALLENGE_2,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'SMS_DAILY_CAP_REACHED', status: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('fails closed BEFORE calling AutoCall or reserving DB when remaining challenge TTL < 30s', async () => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger } = createSilentLogger();
    const fetchImpl = vi.fn();

    const delivery = createAutoCallSmsOtpDelivery(BASE_CONFIG, {
      guardStore: guard.store,
      clock: () => now,
      fetchImpl,
      logger,
    });

    await expect(delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 29_000),
      purpose: 'login',
      locale: 'ru',
    })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE', status: 503 });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(guard.rows.size).toBe(0);
    expect(guard.getTotalAttempts()).toBe(0);
  });

  it('maps 429 with retry_after to OTP_RATE_LIMITED without retrying and conservatively counts the attempt', async () => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger, entries } = createSilentLogger();
    const fetchImpl: typeof fetch = vi.fn(async () => Response.json(
      { error: 'too_many_requests', message: `Rate limit for ${TEST_PHONE}`, retry_after: 120 },
      { status: 429 },
    ));

    const delivery = createAutoCallSmsOtpDelivery(
      { ...BASE_CONFIG, dailyCap: 1, totalCap: 5 },
      { guardStore: guard.store, clock: () => now, fetchImpl, logger },
    );

    await expect(delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({
      code: 'OTP_RATE_LIMITED',
      status: 429,
      retryAfterSeconds: 120,
      preservesCurrentCode: true,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(guard.rows.get(CHALLENGE_1)?.status).toBe('failed');
    expect(guard.getTotalAttempts()).toBe(1);
    // Conservative counting: failed reserved attempt still consumes daily cap slot!
    await expect(delivery.deliver({
      challengeId: CHALLENGE_2,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'SMS_DAILY_CAP_REACHED', status: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    for (const log of entries) {
      expect(log).not.toContain(TEST_TOKEN);
      expect(log).not.toContain(TEST_PHONE);
      expect(log).not.toContain(TEST_CODE);
    }
  });

  it.each([
    ['401 unauthorized', 401, { message: `Unauthenticated token ${TEST_TOKEN}` }, 'failed'],
    ['402 insufficient_balance', 402, { error: 'insufficient_balance', message: 'Баланс 0 ₸' }, 'failed'],
    ['422 invalid_number', 422, { error: 'invalid_number', message: `Bad ${TEST_PHONE}` }, 'failed'],
    ['422 country_not_allowed', 422, { error: 'country_not_allowed', message: 'KZ only' }, 'failed'],
    ['422 channel_unavailable', 422, { error: 'channel_unavailable', message: 'SMS off' }, 'failed'],
    ['451 law_restricted', 451, { error: 'law_restricted', message: 'Restricted' }, 'failed'],
    ['503 server error', 503, { message: `Upstream error for ${TEST_PHONE} code ${TEST_CODE}` }, 'ambiguous_timeout'],
  ] as const)('handles %s fail-closed with zero retries, conservative budget counting, and zero PII/secret/OTP leakage', async (_label, status, body, expectedDispatchStatus) => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger, entries } = createSilentLogger();
    const fetchImpl: typeof fetch = vi.fn(async () => Response.json(body, { status }));

    const delivery = createAutoCallSmsOtpDelivery(
      { ...BASE_CONFIG, dailyCap: 1, totalCap: 1 },
      { guardStore: guard.store, clock: () => now, fetchImpl, logger },
    );

    let thrown: unknown;
    try {
      await delivery.deliver({
        challengeId: CHALLENGE_1,
        phoneE164: TEST_PHONE,
        code: TEST_CODE,
        expiresAt: new Date(now.getTime() + 300_000),
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AuthError);
    const authErr = thrown as AuthError;
    expect(authErr.code).toBe('AUTH_UNAVAILABLE');
    expect(authErr.status).toBe(503);
    expect(authErr.message).not.toContain(TEST_TOKEN);
    expect(authErr.message).not.toContain(TEST_PHONE);
    expect(authErr.message).not.toContain(TEST_CODE);
    expect(authErr.message).not.toContain('Баланс');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(guard.rows.get(CHALLENGE_1)?.status).toBe(expectedDispatchStatus);
    expect(guard.getTotalAttempts()).toBe(1);
    // Conservative: even on the next UTC day, totalCap=1 blocks further outbound calls!
    const nextDayDelivery = createAutoCallSmsOtpDelivery(
      { ...BASE_CONFIG, dailyCap: 1, totalCap: 1 },
      { guardStore: guard.store, clock: () => new Date('2026-12-21T10:00:00Z'), fetchImpl, logger },
    );
    await expect(nextDayDelivery.deliver({
      challengeId: CHALLENGE_2,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date('2026-12-21T10:05:00Z'),
    })).rejects.toMatchObject({ code: 'SMS_TOTAL_CAP_REACHED', status: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    for (const log of entries) {
      expect(log).not.toContain(TEST_TOKEN);
      expect(log).not.toContain(TEST_PHONE);
      expect(log).not.toContain(TEST_CODE);
      expect(log).not.toContain('Баланс');
    }
  });

  it('never retries on timeout, marks row ambiguous_timeout, and counts it against daily and total caps', async () => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger } = createSilentLogger();
    const fetchImpl: typeof fetch = vi.fn(async () => {
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    });

    const delivery = createAutoCallSmsOtpDelivery(
      { ...BASE_CONFIG, dailyCap: 1, totalCap: 2 },
      { guardStore: guard.store, clock: () => now, fetchImpl, logger },
    );

    await expect(delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE', status: 503 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(guard.rows.get(CHALLENGE_1)?.status).toBe('ambiguous_timeout');

    await expect(delivery.deliver({
      challengeId: CHALLENGE_2,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'SMS_DAILY_CAP_REACHED', status: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('enforces per-challenge idempotency without double-counting totalAttempts', async () => {
    const now = new Date('2026-12-20T10:00:00Z');
    const guard = createInMemoryGuardStore();
    const { logger } = createSilentLogger();
    const fetchImpl: typeof fetch = vi.fn(async () => Response.json(
      { id: 1, channel: 'sms', status: 'sent' },
      { status: 201 },
    ));

    const delivery = createAutoCallSmsOtpDelivery(BASE_CONFIG, {
      guardStore: guard.store,
      clock: () => now,
      fetchImpl,
      logger,
    });

    await expect(delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).resolves.toEqual({ mode: 'sms', status: 'sent' });

    await expect(delivery.deliver({
      challengeId: CHALLENGE_1,
      phoneE164: TEST_PHONE,
      code: TEST_CODE,
      expiresAt: new Date(now.getTime() + 300_000),
    })).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE', status: 503 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(guard.getTotalAttempts()).toBe(1);
    expect(CHALLENGE_3).toBeTruthy();
  });
});

describe('Strict AutoCall URL pinning, pilot caps (10/day + 60 total), and Seller Telegram contact independence', () => {
  const VALID_SMS_ENV = {
    NODE_ENV: 'production',
    IDENTITY_COOKIE_SECURE: 'true',
    OTP_DELIVERY_MODE: 'sms',
    AUTOCALL_API_TOKEN: TEST_TOKEN,
  };

  const VALID_TG_VARS = {
    TELEGRAM_BOT_TOKEN: '123456789:AAH_test_bot_token_0000000000000',
    TELEGRAM_BOT_USERNAME: 'astap_auth_bot',
    TELEGRAM_BOT_WEBHOOK_SECRET: 'w'.repeat(40),
  };

  it('defaults pilot caps to 10/day and 60 total cumulative and pins production URL to https://autocall.kz/api/v1', () => {
    expect(DEFAULT_AUTOCALL_SMS_DAILY_CAP).toBe(10);
    expect(DEFAULT_AUTOCALL_SMS_TOTAL_CAP).toBe(60);

    const parsed = validateAutoCallSmsConfig(VALID_SMS_ENV);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.apiBaseUrl.href).toBe('https://autocall.kz/api/v1');
      expect(parsed.dailyCap).toBe(10);
      expect(parsed.totalCap).toBe(60);
      expect(parsed.timeoutMs).toBe(8000);
    }

    // Trailing slash normalizes cleanly to exact pinned URL.
    const withSlash = validateAutoCallApiBaseUrl('https://autocall.kz/api/v1/');
    expect('invalid' in withSlash).toBe(false);
    if (!('invalid' in withSlash)) {
      expect(withSlash.href).toBe('https://autocall.kz/api/v1');
    }
  });

  it('rejects non-autocall HTTPS hosts, custom ports, wrong paths, credentials, query/hash, and unauthorized loopback URLs', () => {
    const forbiddenUrls = [
      'https://evil.example/api/v1',
      'https://sub.autocall.kz/api/v1',
      'https://autocall.kz:8443/api/v1',
      'https://autocall.kz/api/v2',
      'https://autocall.kz/',
      'https://autocall.kz/api/v1/otp/sms',
      'http://autocall.kz/api/v1',
      'https://user:pass@autocall.kz/api/v1',
      'https://autocall.kz/api/v1?x=1',
      'https://autocall.kz/api/v1#frag',
      'http://127.0.0.1:3197/api/v1',
      'http://localhost:3197/api/v1',
    ];
    for (const url of forbiddenUrls) {
      expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_API_BASE_URL: url }).ok, url).toBe(false);
      expect(readOtpDeliveryConfig({ ...VALID_SMS_ENV, AUTOCALL_API_BASE_URL: url }).ok, url).toBe(false);
    }

    // Loopback STILL rejected if AUTOCALL_ALLOW_LOOPBACK_MOCK=1 while IDENTITY_COOKIE_SECURE=true or unset in prod.
    expect(validateAutoCallSmsConfig({
      ...VALID_SMS_ENV,
      AUTOCALL_API_BASE_URL: 'http://127.0.0.1:3197/api/v1',
      AUTOCALL_ALLOW_LOOPBACK_MOCK: '1',
    }).ok).toBe(false);

    expect(validateAutoCallSmsConfig({
      NODE_ENV: 'production',
      OTP_DELIVERY_MODE: 'sms',
      AUTOCALL_API_TOKEN: TEST_TOKEN,
      AUTOCALL_API_BASE_URL: 'http://127.0.0.1:3197/api/v1',
      AUTOCALL_ALLOW_LOOPBACK_MOCK: '1',
    }).ok).toBe(false);

    // Loopback STILL rejected if IDENTITY_COOKIE_SECURE=false without AUTOCALL_ALLOW_LOOPBACK_MOCK=1.
    expect(validateAutoCallSmsConfig({
      NODE_ENV: 'test',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'sms',
      AUTOCALL_API_TOKEN: TEST_TOKEN,
      AUTOCALL_API_BASE_URL: 'http://127.0.0.1:3197/api/v1',
    }).ok).toBe(false);

    // Loopback accepted ONLY with BOTH IDENTITY_COOKIE_SECURE=false AND AUTOCALL_ALLOW_LOOPBACK_MOCK=1 AND exact /api/v1 path!
    expect(validateAutoCallSmsConfig({
      NODE_ENV: 'test',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'sms',
      AUTOCALL_API_TOKEN: TEST_TOKEN,
      AUTOCALL_API_BASE_URL: 'http://127.0.0.1:3197/api/v1',
      AUTOCALL_ALLOW_LOOPBACK_MOCK: '1',
    }).ok).toBe(true);

    expect(validateAutoCallSmsConfig({
      NODE_ENV: 'test',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'sms',
      AUTOCALL_API_TOKEN: TEST_TOKEN,
      AUTOCALL_API_BASE_URL: 'http://localhost:3197/api/v1/',
      AUTOCALL_ALLOW_LOOPBACK_MOCK: '1',
    }).ok).toBe(true);

    // Even with opt-in, loopback wrong path or non-loopback host is rejected!
    expect(validateAutoCallSmsConfig({
      NODE_ENV: 'test',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'sms',
      AUTOCALL_API_TOKEN: TEST_TOKEN,
      AUTOCALL_API_BASE_URL: 'http://127.0.0.1:3197/api/v2',
      AUTOCALL_ALLOW_LOOPBACK_MOCK: '1',
    }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({
      NODE_ENV: 'test',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'sms',
      AUTOCALL_API_TOKEN: TEST_TOKEN,
      AUTOCALL_API_BASE_URL: 'https://evil.example/api/v1',
      AUTOCALL_ALLOW_LOOPBACK_MOCK: '1',
    }).ok).toBe(false);
  });

  it('validates token, brand, dailyCap, totalCap, and timeoutMs fail-closed', () => {
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_API_TOKEN: '' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_API_TOKEN: 'short123' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_API_TOKEN: 'has space 1234567890' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_BRAND: 'A'.repeat(31) }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_DAILY_CAP: '0' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_DAILY_CAP: '501' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_DAILY_CAP: 'abc' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_TOTAL_CAP: '0' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_TOTAL_CAP: '5001' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_TOTAL_CAP: 'abc' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_DAILY_CAP: '20', AUTOCALL_SMS_TOTAL_CAP: '10' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_TIMEOUT_MS: '500' }).ok).toBe(false);
    expect(validateAutoCallSmsConfig({ ...VALID_SMS_ENV, AUTOCALL_SMS_TIMEOUT_MS: '20000' }).ok).toBe(false);
  });

  it('reports non-secret runtime channel capabilities and enforces explicit channel boundaries', () => {
    expect(readOtpChannelsCapabilities({ NODE_ENV: 'test', IDENTITY_COOKIE_SECURE: 'false' }))
      .toEqual({ primary: 'test', fallback: null });
    expect(readOtpChannelsCapabilities({ ...VALID_SMS_ENV }))
      .toEqual({ primary: 'sms', fallback: null });
    expect(readOtpChannelsCapabilities({ ...VALID_SMS_ENV, OTP_DELIVERY_MODE: 'sms_telegram', ...VALID_TG_VARS }))
      .toEqual({ primary: 'sms', fallback: 'telegram' });
    expect(readOtpChannelsCapabilities({ ...VALID_SMS_ENV, OTP_DELIVERY_MODE: 'sms_telegram' }))
      .toBeNull();

    expect(() => resolveOtpDelivery({ env: VALID_SMS_ENV, channel: 'telegram' }))
      .toThrow(AuthError);
    expect(() => resolveOtpDelivery({
      env: { NODE_ENV: 'production', IDENTITY_COOKIE_SECURE: 'true', OTP_DELIVERY_MODE: 'telegram', ...VALID_TG_VARS },
      channel: 'sms',
    })).toThrow(AuthError);
  });

  it('keeps Seller Telegram contact linking & webhook active in sms and sms_telegram modes when Telegram bot vars are configured', () => {
    const smsWithTgEnv = { ...VALID_SMS_ENV, ...VALID_TG_VARS };
    expect(readOtpDeliveryConfig(smsWithTgEnv).ok).toBe(true);
    const botInSmsMode = resolveTelegramContactBot(smsWithTgEnv);
    expect(botInSmsMode).not.toBeNull();
    expect(botInSmsMode?.botUsername).toBe('astap_auth_bot');

    const runtimeInSmsMode = readTelegramBotRuntimeConfig(smsWithTgEnv);
    expect(runtimeInSmsMode?.webhookSecret).toBe(VALID_TG_VARS.TELEGRAM_BOT_WEBHOOK_SECRET);

    expect(resolveTelegramContactBot(VALID_SMS_ENV)).toBeNull();
    expect(readTelegramBotRuntimeConfig(VALID_SMS_ENV)).toBeNull();

    expect(resolveTelegramContactBot({ NODE_ENV: 'test', IDENTITY_COOKIE_SECURE: 'false', OTP_DELIVERY_MODE: 'test', ...VALID_TG_VARS })).toBeNull();
  });
});
