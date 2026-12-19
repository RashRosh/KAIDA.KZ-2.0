import { createServer, type Server } from 'node:http';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { requestOtp } from '../../src/modules/identity/application/request-otp';
import { verifyOtp } from '../../src/modules/identity/application/verify-otp';
import { OperatorManualOtpError, revealOperatorManualOtp } from '../../src/modules/identity/application/operator-manual-otp';
import { parseIdentityConfig } from '../../src/modules/identity/config/identity.config';
import { createTelegramOtpDelivery } from '../../src/modules/identity/delivery/telegram-otp-delivery';
import { handleTelegramWebhookUpdate } from '../../src/modules/identity/delivery/telegram-webhook';
import { requestPointContactCode, confirmPointContactCode } from '../../src/modules/locations/details/point-details.application';
import {
  addPilotSellerAllowlistEntry,
  isPilotSellerAllowed,
  removePilotSellerAllowlistEntry,
} from '../../src/modules/sellers/application/pilot-seller-access';
import { POST as webhookPost } from '../../src/app/api/integrations/telegram/webhook/route';
import { POST as manualOtpPost } from '../../src/app/api/operator/pilot/manual-otp/route';
import { GET as allowlistGet, POST as allowlistPost, DELETE as allowlistDelete } from '../../src/app/api/operator/pilot/allowlist/route';
import { POST as sellerSetupPost } from '../../src/app/api/seller/setup/route';
import { GET as sellerMeGet } from '../../src/app/api/seller/me/route';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { connectTestDatabase } from './database';
import { createTelegramBotStubState, handleTelegramStubRequest, type TelegramBotStubState } from '../support/telegram-bot-stub';

const IDENTITY_SECRET_HEX = '2222222222222222222222222222222222222222222222222222222222222222';
const BOT_TOKEN = '123456789:AAH_integration_stub_bot_token_00000';
const BOT_USERNAME = 'kaida_test_auth_bot';
const WEBHOOK_SECRET = 'integration_webhook_secret_token_0123456789';

const PHONES = {
  operator: '+77000940101',
  operator2: '+77000940102',
  seller: '+77000940111',
  extraPointPhone: '+77000940112',
  buyer: '+77000940121',
  racePhone: '+77000940131',
};

const identityConfig = parseIdentityConfig({
  IDENTITY_OTP_HMAC_SECRET_HEX: IDENTITY_SECRET_HEX,
  IDENTITY_COOKIE_SECURE: 'false',
  IDENTITY_OTP_TTL_SECONDS: '300',
  IDENTITY_SESSION_TTL_SECONDS: '86400',
});

let testDb: Awaited<ReturnType<typeof connectTestDatabase>>;
let stubServer: Server;
let stubPort: number;
let stubState: TelegramBotStubState;

function extractToken(botUrl: string): string {
  const match = /\?start=([A-Za-z0-9_-]+)$/.exec(botUrl);
  if (!match) throw new Error(`Missing start token in ${botUrl}`);
  return match[1]!;
}

function extractSixDigitCode(text: string): string {
  const match = /\b([0-9]{6})\b/.exec(text);
  if (!match) throw new Error(`Missing 6-digit code in "${text}"`);
  return match[1]!;
}

async function cleanupPhones() {
  const all = Object.values(PHONES);
  await testDb.pool.query('DELETE FROM operator_manual_otp_events WHERE target_phone_e164 = ANY($1)', [all]);
  await testDb.pool.query('DELETE FROM telegram_otp_link_tokens WHERE phone_e164 = ANY($1)', [all]);
  await testDb.pool.query('DELETE FROM telegram_otp_links WHERE phone_e164 = ANY($1)', [all]);
  await testDb.pool.query('DELETE FROM pilot_seller_allowlist WHERE phone_e164 = ANY($1)', [all]);
  await testDb.pool.query('DELETE FROM contact_verification_challenges WHERE phone_e164 = ANY($1)', [all]);
  await testDb.pool.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
  )`, [all]);
  await testDb.pool.query(`DELETE FROM locations WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
  )`, [all]);
  await testDb.pool.query(`DELETE FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))`, [all]);
  await testDb.pool.query(`DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))`, [all]);
  await testDb.pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164 = ANY($1)', [all]);
  await testDb.pool.query('DELETE FROM users WHERE phone_e164 = ANY($1)', [all]);
}

async function createSessionFor(phone: string): Promise<{ userId: string; sessionToken: string }> {
  const requested = await requestOtp(
    { phone },
    {
      database: testDb.db,
      config: identityConfig,
      sourceProtection: false,
      delivery: { async deliver({ code }) { return { mode: 'test' as const, code }; } },
    },
  );
  const verified = await verifyOtp(
    { challengeId: requested.challenge.id, code: requested.delivery.code },
    { database: testDb.db, config: identityConfig },
  );
  return { userId: verified.user.id, sessionToken: verified.sessionToken };
}

beforeAll(async () => {
  testDb = await connectTestDatabase();
  stubState = createTelegramBotStubState(BOT_TOKEN);
  stubServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const init: RequestInit = { method: req.method, headers };
    if (req.method !== 'GET' && req.method !== 'HEAD') init.body = Buffer.concat(chunks);
    const response = await handleTelegramStubRequest(
      new Request(`http://127.0.0.1:${stubPort}${req.url}`, init),
      stubState,
    );
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => {
    stubServer.listen(0, '127.0.0.1', () => {
      const address = stubServer.address();
      stubPort = typeof address === 'object' && address ? address.port : 0;
      resolve();
    });
  });
});

afterAll(async () => {
  await cleanupPhones();
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
  await testDb.pool.end();
});

beforeEach(async () => {
  stubState.messages.length = 0;
  stubState.blockedChatIds.clear();
  await cleanupPhones();
});

describe('P2 Telegram Bot OTP lifecycle, spoofing rejection, and 403 re-link', () => {
  it('completes first-time link -> contact verification -> code wipe -> login -> repeat instant delivery -> 403 re-link', async () => {
    let now = new Date('2026-12-19T12:00:00Z');
    const clock = () => now;
    const telegramConfig = {
      botToken: BOT_TOKEN,
      botUsername: BOT_USERNAME,
      apiBaseUrl: new URL(`http://127.0.0.1:${stubPort}`),
    };
    const delivery = createTelegramOtpDelivery(telegramConfig, {
      database: testDb.db,
      clock,
      identityConfig,
    });

    // 1. Unlinked phone -> link_required, NEVER returns code in receipt.
    const first = await requestOtp(
      { phone: PHONES.buyer, locale: 'ru' },
      { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery },
    );
    expect(first.delivery.mode).toBe('telegram');
    expect('code' in first.delivery).toBe(false);
    expect(first.delivery.status).toBe('link_required');
    if (first.delivery.status !== 'link_required') throw new Error('expected link_required');
    const token = extractToken(first.delivery.botUrl);

    // 2. Spoofed /start in group chat is ignored.
    const groupStart = await handleTelegramWebhookUpdate({
      update_id: 100,
      message: {
        from: { id: 94001, is_bot: false },
        chat: { id: -5000, type: 'group' },
        text: `/start ${token}`,
      },
    }, { telegramConfig, database: testDb.db, clock, identityConfig });
    expect(groupStart.status).toBe(200);
    expect(stubState.messages).toHaveLength(0);

    // 3. Valid private /start <token> prompts with request_contact keyboard.
    await handleTelegramWebhookUpdate({
      update_id: 101,
      message: {
        from: { id: 94001, is_bot: false },
        chat: { id: 94001, type: 'private' },
        text: `/start ${token}`,
      },
    }, { telegramConfig, database: testDb.db, clock, identityConfig });
    expect(stubState.messages).toHaveLength(1);
    expect(stubState.messages[0]!.replyMarkup).toMatchObject({
      keyboard: [[{ request_contact: true }]],
    });

    // 4. Spoofed forwarded contact (contact.user_id !== from.id) -> rejected, no link, no code.
    await handleTelegramWebhookUpdate({
      update_id: 102,
      message: {
        from: { id: 94001, is_bot: false },
        chat: { id: 94001, type: 'private' },
        contact: { phone_number: PHONES.buyer, user_id: 99999 },
      },
    }, { telegramConfig, database: testDb.db, clock, identityConfig });
    expect((await testDb.pool.query('SELECT * FROM telegram_otp_links WHERE phone_e164=$1', [PHONES.buyer])).rowCount).toBe(0);
    expect(stubState.messages.at(-1)!.text).not.toMatch(/\b[0-9]{6}\b/);

    // 5. Wrong phone number contact -> rejected, no link, no code.
    await handleTelegramWebhookUpdate({
      update_id: 103,
      message: {
        from: { id: 94001, is_bot: false },
        chat: { id: 94001, type: 'private' },
        contact: { phone_number: '+77009990000', user_id: 94001 },
      },
    }, { telegramConfig, database: testDb.db, clock, identityConfig });
    expect((await testDb.pool.query('SELECT * FROM telegram_otp_links WHERE phone_e164=$1', [PHONES.buyer])).rowCount).toBe(0);
    expect(stubState.messages.at(-1)!.text).not.toMatch(/\b[0-9]{6}\b/);

    // 6. Matching contact (even without leading '+') -> creates link, wipes code_encrypted, sends 6-digit code.
    await handleTelegramWebhookUpdate({
      update_id: 104,
      message: {
        from: { id: 94001, is_bot: false },
        chat: { id: 94001, type: 'private' },
        contact: { phone_number: PHONES.buyer.slice(1), user_id: 94001 },
      },
    }, { telegramConfig, database: testDb.db, clock, identityConfig });
    const linkRows = (await testDb.pool.query('SELECT telegram_user_id, telegram_chat_id FROM telegram_otp_links WHERE phone_e164=$1', [PHONES.buyer])).rows;
    expect(linkRows).toHaveLength(1);
    const tokenRows = (await testDb.pool.query('SELECT code_encrypted, delivered_at FROM telegram_otp_link_tokens WHERE phone_e164=$1', [PHONES.buyer])).rows;
    expect(tokenRows[0].code_encrypted).toBeNull();
    expect(tokenRows[0].delivered_at).toBeInstanceOf(Date);

    const code = extractSixDigitCode(stubState.messages.at(-1)!.text);
    const verified = await verifyOtp(
      { challengeId: first.challenge.id, code },
      { database: testDb.db, clock, config: identityConfig },
    );
    expect(verified.user.phoneE164).toBe(PHONES.buyer);

    // 7. Repeat login (65 seconds later) -> instant delivery (status: 'sent'), NO encrypted code written to DB.
    now = new Date(now.getTime() + 65_000);
    const second = await requestOtp(
      { phone: PHONES.buyer, locale: 'kk' },
      { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery },
    );
    expect(second.delivery).toEqual({ mode: 'telegram', status: 'sent', botUsername: BOT_USERNAME });
    const secondCode = extractSixDigitCode(stubState.messages.at(-1)!.text);
    expect(stubState.messages.at(-1)!.text).toContain('кіру коды');
    const pendingAfterRepeat = (await testDb.pool.query(
      'SELECT count(*)::int AS n FROM telegram_otp_link_tokens WHERE phone_e164=$1 AND code_encrypted IS NOT NULL',
      [PHONES.buyer],
    )).rows[0].n;
    expect(pendingAfterRepeat).toBe(0);
    const secondVerified = await verifyOtp(
      { challengeId: second.challenge.id, code: secondCode },
      { database: testDb.db, clock, config: identityConfig },
    );
    expect(secondVerified.user.phoneE164).toBe(PHONES.buyer);

    // 8. User blocks the bot (403 Forbidden) -> stale link deleted and automatically falls back to link_required.
    now = new Date(now.getTime() + 65_000);
    stubState.blockedChatIds.add(94001);
    const third = await requestOtp(
      { phone: PHONES.buyer, locale: 'ru' },
      { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery },
    );
    expect(third.delivery.mode).toBe('telegram');
    expect(third.delivery.status).toBe('link_required');
    expect((await testDb.pool.query('SELECT * FROM telegram_otp_links WHERE phone_e164=$1', [PHONES.buyer])).rowCount).toBe(0);
  });

  it('guarantees strictly one winner in a bot-vs-operator atomic claim race', async () => {
    const now = new Date('2026-12-19T13:00:00Z');
    const clock = () => now;
    const telegramConfig = {
      botToken: BOT_TOKEN,
      botUsername: BOT_USERNAME,
      apiBaseUrl: new URL(`http://127.0.0.1:${stubPort}`),
    };
    const delivery = createTelegramOtpDelivery(telegramConfig, {
      database: testDb.db,
      clock,
      identityConfig,
    });

    const operator = await createSessionFor(PHONES.operator);
    await addPilotSellerAllowlistEntry({ phone: PHONES.racePhone, note: 'Race test', addedByUserId: operator.userId }, testDb.db);

    const issued = await requestOtp(
      { phone: PHONES.racePhone },
      { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery },
    );
    if (issued.delivery.status !== 'link_required') throw new Error('expected link_required');
    const token = extractToken(issued.delivery.botUrl);

    await handleTelegramWebhookUpdate({
      update_id: 201,
      message: {
        from: { id: 94099, is_bot: false },
        chat: { id: 94099, type: 'private' },
        text: `/start ${token}`,
      },
    }, { telegramConfig, database: testDb.db, clock, identityConfig });
    stubState.messages.length = 0;

    // Fire bot contact claim and operator manual reveal simultaneously.
    const [botOutcome, opOutcome] = await Promise.allSettled([
      handleTelegramWebhookUpdate({
        update_id: 202,
        message: {
          from: { id: 94099, is_bot: false },
          chat: { id: 94099, type: 'private' },
          contact: { phone_number: PHONES.racePhone, user_id: 94099 },
        },
      }, { telegramConfig, database: testDb.db, clock, identityConfig }),
      revealOperatorManualOtp(
        { operatorUserId: operator.userId, phone: PHONES.racePhone, reason: 'Race test' },
        { database: testDb.db, clock, config: identityConfig, env: { OPERATOR_PHONES: PHONES.operator } },
      ),
    ]);

    expect(botOutcome.status).toBe('fulfilled');
    const botSentCode = stubState.messages.some((m) => /\b[0-9]{6}\b/.test(m.text));
    const operatorGotCode = opOutcome.status === 'fulfilled';
    // Exactly one of bot or operator wins the encrypted OTP!
    expect(Number(botSentCode) + Number(operatorGotCode)).toBe(1);
    const remainingEncrypted = (await testDb.pool.query(
      'SELECT code_encrypted FROM telegram_otp_link_tokens WHERE phone_e164=$1',
      [PHONES.racePhone],
    )).rows[0].code_encrypted;
    expect(remainingEncrypted).toBeNull();
  });

  it('wipes code_encrypted on OTP_ATTEMPTS_EXHAUSTED and OTP_EXPIRED and blocks webhook/operator delivery for exhausted challenges', async () => {
    let now = new Date('2026-12-19T15:00:00Z');
    const clock = () => now;
    const telegramConfig = {
      botToken: BOT_TOKEN,
      botUsername: BOT_USERNAME,
      apiBaseUrl: new URL(`http://127.0.0.1:${stubPort}`),
    };
    const delivery = createTelegramOtpDelivery(telegramConfig, {
      database: testDb.db,
      clock,
      identityConfig,
    });

    const operator = await createSessionFor(PHONES.operator);
    await addPilotSellerAllowlistEntry({ phone: PHONES.racePhone, note: 'Exhaustion test', addedByUserId: operator.userId }, testDb.db);

    // 1. Exhaustion wipes code_encrypted and prevents webhook/operator reveal.
    const issued = await requestOtp(
      { phone: PHONES.racePhone },
      { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery, generateCode: () => '123456' },
    );
    if (issued.delivery.status !== 'link_required') throw new Error('expected link_required');
    const token = extractToken(issued.delivery.botUrl);

    for (let attempt = 1; attempt <= 5; attempt++) {
      await expect(verifyOtp(
        { challengeId: issued.challenge.id, code: '000000' },
        { database: testDb.db, clock, config: identityConfig },
      )).rejects.toMatchObject({ code: attempt < 5 ? 'INVALID_OTP' : 'OTP_ATTEMPTS_EXHAUSTED' });
    }

    const afterExhaust = (await testDb.pool.query(
      'SELECT code_encrypted FROM telegram_otp_link_tokens WHERE challenge_id = $1',
      [issued.challenge.id],
    )).rows[0];
    expect(afterExhaust.code_encrypted).toBeNull();

    // Even if code_encrypted were still present on an exhausted challenge, webhook and operator must refuse it.
    await testDb.pool.query(
      "UPDATE telegram_otp_link_tokens SET code_encrypted = 'v1:stub:stub:stub' WHERE challenge_id = $1",
      [issued.challenge.id],
    );
    await handleTelegramWebhookUpdate({
      update_id: 301,
      message: {
        from: { id: 94301, is_bot: false },
        chat: { id: 94301, type: 'private' },
        text: `/start ${token}`,
      },
    }, { telegramConfig, database: testDb.db, clock, identityConfig });
    expect(stubState.messages.at(-1)!.text).toContain('устарела');
    expect((await testDb.pool.query('SELECT code_encrypted FROM telegram_otp_link_tokens WHERE challenge_id = $1', [issued.challenge.id])).rows[0].code_encrypted).toBeNull();

    await testDb.pool.query(
      "UPDATE telegram_otp_link_tokens SET code_encrypted = 'v1:stub:stub:stub' WHERE challenge_id = $1",
      [issued.challenge.id],
    );
    await expect(revealOperatorManualOtp(
      { operatorUserId: operator.userId, phone: PHONES.racePhone, reason: 'Exhausted test' },
      { database: testDb.db, clock, config: identityConfig, env: { OPERATOR_PHONES: PHONES.operator } },
    )).rejects.toMatchObject({ code: 'NO_ACTIVE_OTP', status: 404 });
    expect((await testDb.pool.query('SELECT code_encrypted FROM telegram_otp_link_tokens WHERE challenge_id = $1', [issued.challenge.id])).rows[0].code_encrypted).toBeNull();

    // 2. Expiry wipes code_encrypted on verify attempt.
    now = new Date(now.getTime() + 65_000);
    const second = await requestOtp(
      { phone: PHONES.racePhone },
      { database: testDb.db, clock, config: identityConfig, sourceProtection: false, delivery, generateCode: () => '654321' },
    );
    expect((await testDb.pool.query('SELECT code_encrypted FROM telegram_otp_link_tokens WHERE challenge_id = $1', [second.challenge.id])).rows[0].code_encrypted).not.toBeNull();

    now = new Date(now.getTime() + 305_000);
    await expect(verifyOtp(
      { challengeId: second.challenge.id, code: '654321' },
      { database: testDb.db, clock, config: identityConfig },
    )).rejects.toMatchObject({ code: 'OTP_EXPIRED', status: 410 });
    expect((await testDb.pool.query('SELECT code_encrypted FROM telegram_otp_link_tokens WHERE challenge_id = $1', [second.challenge.id])).rows[0].code_encrypted).toBeNull();
  });
});

describe('P2 Operator fallback (2A + 3A), webhook secret auth, and pilot seller allowlist (1A)', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://kaida:kaida_local@127.0.0.1:5432/kaida_test';
    process.env.IDENTITY_OTP_HMAC_SECRET_HEX = IDENTITY_SECRET_HEX;
    process.env.IDENTITY_COOKIE_SECURE = 'false';
    process.env.OTP_DELIVERY_MODE = 'telegram';
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    process.env.TELEGRAM_BOT_USERNAME = BOT_USERNAME;
    process.env.TELEGRAM_BOT_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.TELEGRAM_API_BASE_URL = `http://127.0.0.1:${stubPort}`;
    process.env.OPERATOR_PHONES = `${PHONES.operator},${PHONES.operator2}`;
    process.env.PILOT_SELLER_ALLOWLIST_MODE = 'allowlist';
    process.env.PILOT_SELLER_PHONES = '';
  });

  afterAll(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('rejects Telegram webhook with wrong/missing secret (401) and returns 404 when telegram mode is off', async () => {
    const missingSecret = await webhookPost(new NextRequest('http://127.0.0.1:3100/api/integrations/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ update_id: 1 }),
    }));
    expect(missingSecret.status).toBe(401);

    const wrongSecret = await webhookPost(new NextRequest('http://127.0.0.1:3100/api/integrations/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong'.padEnd(40, 'x') },
      body: JSON.stringify({ update_id: 1 }),
    }));
    expect(wrongSecret.status).toBe(401);

    const validSecret = await webhookPost(new NextRequest('http://127.0.0.1:3100/api/integrations/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: 1 }),
    }));
    expect(validSecret.status).toBe(200);

    process.env.OTP_DELIVERY_MODE = 'test';
    const disabled = await webhookPost(new NextRequest('http://127.0.0.1:3100/api/integrations/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: 1 }),
    }));
    expect(disabled.status).toBe(404);
  });

  it('enforces 404 for non-operators, blocks operator targets and arbitrary buyers, audits one-time reveal, and gates seller setup', async () => {
    const operator = await createSessionFor(PHONES.operator);
    const buyer = await createSessionFor(PHONES.buyer);
    const sellerUser = await createSessionFor(PHONES.seller);

    // Non-operator gets strict 404 on /api/operator/pilot/*.
    const anonAllowlist = await allowlistGet(new NextRequest('http://127.0.0.1:3100/api/operator/pilot/allowlist'));
    expect(anonAllowlist.status).toBe(404);
    const buyerAllowlist = await allowlistGet(new NextRequest('http://127.0.0.1:3100/api/operator/pilot/allowlist', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${buyer.sessionToken}` },
    }));
    expect(buyerAllowlist.status).toBe(404);
    const buyerManual = await manualOtpPost(new NextRequest('http://127.0.0.1:3100/api/operator/pilot/manual-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${buyer.sessionToken}` },
      body: JSON.stringify({ phone: PHONES.seller, reason: 'test' }),
    }));
    expect(buyerManual.status).toBe(404);

    // Unlisted seller cannot set up seller profile (403 PILOT_SELLER_INVITE_ONLY) and gets pilotSellerAllowed=false.
    const meBefore = await sellerMeGet(new NextRequest('http://127.0.0.1:3100/api/seller/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sellerUser.sessionToken}` },
    }));
    expect(meBefore.status).toBe(200);
    expect(await meBefore.json()).toEqual({ seller: null, pilotSellerAllowed: false });

    const setupBlocked = await sellerSetupPost(new NextRequest('http://127.0.0.1:3100/api/seller/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${sellerUser.sessionToken}` },
      body: JSON.stringify({
        seller: { displayName: 'Тест Пилот' },
        location: { name: 'Точка 1', type: 'shop', addressText: 'ул. Абая 1' },
      }),
    }));
    expect(setupBlocked.status).toBe(403);
    expect((await setupBlocked.json()).error.code).toBe('PILOT_SELLER_INVITE_ONLY');

    // Operator adds seller phone to allowlist via API.
    const added = await allowlistPost(new NextRequest('http://127.0.0.1:3100/api/operator/pilot/allowlist', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${operator.sessionToken}` },
      body: JSON.stringify({ phone: PHONES.seller, note: 'Пилот продавец 1' }),
    }));
    expect(added.status).toBe(201);
    expect(await isPilotSellerAllowed({ id: sellerUser.userId, phoneE164: PHONES.seller }, { database: testDb.db })).toBe(true);

    // Operator cannot reveal manual OTP for another operator (403 OPERATOR_TARGET_FORBIDDEN) or arbitrary buyer (403 PILOT_SELLER_REQUIRED).
    const opTarget = await manualOtpPost(new NextRequest('http://127.0.0.1:3100/api/operator/pilot/manual-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${operator.sessionToken}` },
      body: JSON.stringify({ phone: PHONES.operator2, reason: 'Попытка' }),
    }));
    expect(opTarget.status).toBe(403);
    expect((await opTarget.json()).error.code).toBe('OPERATOR_TARGET_FORBIDDEN');

    const buyerTarget = await manualOtpPost(new NextRequest('http://127.0.0.1:3100/api/operator/pilot/manual-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${operator.sessionToken}` },
      body: JSON.stringify({ phone: PHONES.buyer, reason: 'Покупатель' }),
    }));
    expect(buyerTarget.status).toBe(403);
    expect((await buyerTarget.json()).error.code).toBe('PILOT_SELLER_REQUIRED');

    // Allowlisted seller requests OTP in Telegram mode (unlinked -> encrypted envelope stored).
    const now = new Date('2026-12-19T14:00:00Z');
    const delivery = createTelegramOtpDelivery(
      { botToken: BOT_TOKEN, botUsername: BOT_USERNAME, apiBaseUrl: new URL(`http://127.0.0.1:${stubPort}`) },
      { database: testDb.db, clock: () => now, identityConfig },
    );
    // Use fresh clock ahead of createSessionFor timestamp to avoid throttle.
    const futureNow = new Date(Date.now() + 120_000);
    const sellerLoginOtp = await requestOtp(
      { phone: PHONES.seller },
      { database: testDb.db, clock: () => futureNow, config: identityConfig, sourceProtection: false, delivery: createTelegramOtpDelivery({ botToken: BOT_TOKEN, botUsername: BOT_USERNAME, apiBaseUrl: new URL(`http://127.0.0.1:${stubPort}`) }, { database: testDb.db, clock: () => futureNow, identityConfig }) },
    );
    expect(sellerLoginOtp.delivery.status).toBe('link_required');

    // Operator reveals code once -> gets 6 digits, encrypted code wiped, audit written; second reveal fails 404.
    const revealed = await revealOperatorManualOtp(
      { operatorUserId: operator.userId, phone: PHONES.seller, reason: 'Нет Telegram при онбординге' },
      { database: testDb.db, clock: () => futureNow, config: identityConfig },
    );
    expect(revealed.code).toMatch(/^[0-9]{6}$/);
    expect(revealed.purpose).toBe('login');

    await expect(revealOperatorManualOtp(
      { operatorUserId: operator.userId, phone: PHONES.seller, reason: 'Повтор' },
      { database: testDb.db, clock: () => futureNow, config: identityConfig },
    )).rejects.toMatchObject({ code: 'NO_ACTIVE_OTP', status: 404 } satisfies Partial<OperatorManualOtpError>);

    const auditRows = (await testDb.pool.query(
      'SELECT operator_user_id, target_phone_e164, purpose, reason FROM operator_manual_otp_events WHERE target_phone_e164=$1',
      [PHONES.seller],
    )).rows;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      operator_user_id: operator.userId,
      target_phone_e164: PHONES.seller,
      purpose: 'login',
      reason: 'Нет Telegram при онбординге',
    });

    // Seller logs in with the operator-dictated code.
    const verifiedSeller = await verifyOtp(
      { challengeId: sellerLoginOtp.challenge.id, code: revealed.code },
      { database: testDb.db, clock: () => futureNow, config: identityConfig },
    );
    expect(verifiedSeller.user.phoneE164).toBe(PHONES.seller);

    // Allowlisted seller sets up their first point (201).
    const setupAllowed = await sellerSetupPost(new NextRequest('http://127.0.0.1:3100/api/seller/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${sellerUser.sessionToken}` },
      body: JSON.stringify({
        seller: { displayName: 'Тест Пилот' },
        location: { name: 'Точка Пилот', type: 'shop', addressText: 'ул. Абая 1' },
      }),
    }));
    expect(setupAllowed.status).toBe(201);
    const createdSeller = (await setupAllowed.json()).seller as { id: string; locations: Array<{ id: string }> };

    // Decision 3A: Seller adds an extra point phone and requests verification code in Telegram mode -> no `code` in receipt,
    // and operator manual fallback works for this extra point phone too!
    await testDb.pool.query('UPDATE locations SET phone_e164 = $1 WHERE id = $2', [PHONES.extraPointPhone, createdSeller.locations[0]!.id]);
    const pointOtp = await requestPointContactCode(sellerUser.userId, PHONES.extraPointPhone, {
      database: testDb.db,
      clock: () => now,
      delivery,
    });
    expect(pointOtp.delivery.mode).toBe('telegram');
    expect('code' in pointOtp.delivery).toBe(false);
    if (pointOtp.delivery.mode !== 'telegram') throw new Error('expected telegram delivery');
    expect(pointOtp.delivery.status).toBe('link_required');

    const revealedPoint = await revealOperatorManualOtp(
      { operatorUserId: operator.userId, phone: PHONES.extraPointPhone, reason: 'Доп. номер на прилавке без Telegram' },
      { database: testDb.db, clock: () => now, config: identityConfig },
    );
    expect(revealedPoint.purpose).toBe('point_contact');
    expect(revealedPoint.code).toMatch(/^[0-9]{6}$/);

    const confirmedPoint = await confirmPointContactCode(
      sellerUser.userId,
      { challengeId: pointOtp.challenge.id, code: revealedPoint.code },
      { database: testDb.db, clock: () => now },
    );
    expect(confirmedPoint.phoneE164).toBe(PHONES.extraPointPhone);

    // Operator removes seller phone from allowlist -> existing seller STILL stays allowed (protection against locking out existing sellers).
    const removed = await allowlistDelete(new NextRequest('http://127.0.0.1:3100/api/operator/pilot/allowlist', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${operator.sessionToken}` },
      body: JSON.stringify({ phone: PHONES.seller }),
    }));
    expect(removed.status).toBe(200);
    expect(await isPilotSellerAllowed({ id: sellerUser.userId, phoneE164: PHONES.seller }, { database: testDb.db })).toBe(true);
    // Clean check for non-existing-seller phone removal.
    await removePilotSellerAllowlistEntry(PHONES.seller, testDb.db);
  });
});
