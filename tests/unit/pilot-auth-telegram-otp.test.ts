import { describe, expect, it } from 'vitest';
import {
  decryptOtpEnvelope,
  digestOpaqueLinkToken,
  encryptOtpEnvelope,
  generateOpaqueLinkToken,
} from '../../src/modules/identity/crypto/otp-envelope';
import {
  readOtpDeliveryConfig,
  resolveOtpDelivery,
  verifyTelegramWebhookSecret,
} from '../../src/modules/identity/delivery/otp-delivery.config';
import {
  parsePilotSellerAllowlistMode,
  parsePilotSellerEnvPhones,
} from '../../src/modules/sellers/config/pilot-seller-allowlist.config';
import { parseTelegramWebhookUpdate } from '../../src/modules/identity/delivery/telegram-webhook-schema';

const SECRET = Buffer.from('a'.repeat(64), 'hex');
const OTHER_SECRET = Buffer.from('b'.repeat(64), 'hex');

const VALID_TELEGRAM_ENV = {
  NODE_ENV: 'production',
  IDENTITY_COOKIE_SECURE: 'true',
  OTP_DELIVERY_MODE: 'telegram',
  TELEGRAM_BOT_TOKEN: '123456789:AAH_test_bot_token_0000000000000',
  TELEGRAM_BOT_USERNAME: '@kaida_auth_bot',
  TELEGRAM_BOT_WEBHOOK_SECRET: 's'.repeat(40),
};

describe('otp-envelope (AES-256-GCM ephemeral OTP encryption)', () => {
  const context = {
    purpose: 'login' as const,
    challengeId: '10000000-0000-4000-8000-000000000001',
    phoneE164: '+77001112233',
  };

  it('encrypts with random IV and decrypts with matching AAD and key', () => {
    const first = encryptOtpEnvelope(SECRET, context, '482910');
    const second = encryptOtpEnvelope(SECRET, context, '482910');

    expect(first).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain('482910');
    expect(decryptOtpEnvelope(SECRET, context, first)).toBe('482910');
    expect(decryptOtpEnvelope(SECRET, context, second)).toBe('482910');
  });

  it('rejects AAD mismatch (purpose, challengeId, phoneE164), wrong key, and tampering', () => {
    const encrypted = encryptOtpEnvelope(SECRET, context, '123456');

    expect(() => decryptOtpEnvelope(SECRET, { ...context, purpose: 'point_contact' }, encrypted)).toThrow();
    expect(() => decryptOtpEnvelope(SECRET, { ...context, challengeId: '10000000-0000-4000-8000-000000000002' }, encrypted)).toThrow();
    expect(() => decryptOtpEnvelope(SECRET, { ...context, phoneE164: '+77009998877' }, encrypted)).toThrow();
    expect(() => decryptOtpEnvelope(OTHER_SECRET, context, encrypted)).toThrow();

    const parts = encrypted.split(':');
    const tamperedCt = Buffer.from(parts[3]!, 'base64');
    tamperedCt[0] = (tamperedCt[0]! ^ 0xff) & 0xff;
    expect(() => decryptOtpEnvelope(SECRET, context, `v1:${parts[1]}:${parts[2]}:${tamperedCt.toString('base64')}`)).toThrow();

    expect(() => decryptOtpEnvelope(SECRET, context, 'v2:abc:def:ghi')).toThrow();
  });

  it('rejects empty or short (< 32 bytes) HMAC secret keys fail-closed', () => {
    const valid = encryptOtpEnvelope(SECRET, context, '654321');
    for (const weakKey of [Buffer.alloc(0), Buffer.alloc(16, 1), Buffer.alloc(31, 2)]) {
      expect(() => encryptOtpEnvelope(weakKey, context, '654321')).toThrow(/at least 32 bytes/);
      expect(() => decryptOtpEnvelope(weakKey, context, valid)).toThrow(/at least 32 bytes/);
    }
  });

  it('generates 256-bit opaque link tokens and 64-char sha256 hex digests', () => {
    const tokenA = generateOpaqueLinkToken();
    const tokenB = generateOpaqueLinkToken();
    expect(tokenA).not.toBe(tokenB);
    expect(tokenA).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const digest = digestOpaqueLinkToken(tokenA);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(digestOpaqueLinkToken(tokenA));
  });
});

describe('otp-delivery.config (fail-closed production matrix)', () => {
  it('defaults to test outside production when cookies are not secure', () => {
    const resolved = readOtpDeliveryConfig({ NODE_ENV: 'test', IDENTITY_COOKIE_SECURE: 'false' });
    expect(resolved).toEqual({ ok: true, mode: 'test' });
  });

  it('forbids test mode unconditionally whenever cookieSecure is true', () => {
    const explicitSecure = readOtpDeliveryConfig({
      NODE_ENV: 'development',
      IDENTITY_COOKIE_SECURE: 'true',
      OTP_DELIVERY_MODE: 'test',
      OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD: '1',
    });
    expect(explicitSecure.ok).toBe(false);

    const implicitProdSecure = readOtpDeliveryConfig({
      NODE_ENV: 'production',
      OTP_DELIVERY_MODE: 'test',
      OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD: '1',
    });
    expect(implicitProdSecure.ok).toBe(false);
  });

  it('forbids test mode in production without all three local-build E2E opt-in flags', () => {
    expect(readOtpDeliveryConfig({
      NODE_ENV: 'production',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'test',
    }).ok).toBe(false);

    expect(readOtpDeliveryConfig({
      NODE_ENV: 'production',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD: '1',
    }).ok).toBe(false);

    expect(readOtpDeliveryConfig({
      NODE_ENV: 'production',
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'test',
      OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD: '1',
    })).toEqual({ ok: true, mode: 'test' });
  });

  it('defaults to telegram in production and validates bot token, username, secret, and API URL', () => {
    const valid = readOtpDeliveryConfig(VALID_TELEGRAM_ENV);
    expect(valid.ok).toBe(true);
    if (valid.ok && valid.mode === 'telegram') {
      expect(valid.botUsername).toBe('kaida_auth_bot');
      expect(valid.apiBaseUrl.href).toBe('https://api.telegram.org/');
    }

    expect(readOtpDeliveryConfig({ NODE_ENV: 'production', IDENTITY_COOKIE_SECURE: 'true' }).ok).toBe(false);
    expect(readOtpDeliveryConfig({ ...VALID_TELEGRAM_ENV, TELEGRAM_BOT_TOKEN: '' }).ok).toBe(false);
    expect(readOtpDeliveryConfig({ ...VALID_TELEGRAM_ENV, TELEGRAM_BOT_USERNAME: 'https://t.me/+invite' }).ok).toBe(false);
    expect(readOtpDeliveryConfig({ ...VALID_TELEGRAM_ENV, TELEGRAM_BOT_WEBHOOK_SECRET: 'too-short' }).ok).toBe(false);
    expect(readOtpDeliveryConfig({ ...VALID_TELEGRAM_ENV, TELEGRAM_API_BASE_URL: 'http://api.telegram.org' }).ok).toBe(false);
    expect(readOtpDeliveryConfig({ ...VALID_TELEGRAM_ENV, TELEGRAM_API_BASE_URL: 'https://user:pass@api.telegram.org' }).ok).toBe(false);

    const loopback = readOtpDeliveryConfig({
      ...VALID_TELEGRAM_ENV,
      TELEGRAM_API_BASE_URL: 'http://127.0.0.1:3198',
    });
    expect(loopback.ok).toBe(true);
  });

  it('resolveOtpDelivery throws fail-closed 503 AUTH_UNAVAILABLE on invalid config', () => {
    expect(() => resolveOtpDelivery({
      env: { NODE_ENV: 'production', IDENTITY_COOKIE_SECURE: 'true', OTP_DELIVERY_MODE: 'test' },
    })).toThrow(/AUTH_UNAVAILABLE|отправить код/i);
  });

  it('compares Telegram webhook secret headers safely', () => {
    const secret = 'k'.repeat(40);
    expect(verifyTelegramWebhookSecret(secret, secret)).toBe(true);
    expect(verifyTelegramWebhookSecret(null, secret)).toBe(false);
    expect(verifyTelegramWebhookSecret('', secret)).toBe(false);
    expect(verifyTelegramWebhookSecret('k'.repeat(39), secret)).toBe(false);
    expect(verifyTelegramWebhookSecret(`${'k'.repeat(39)}x`, secret)).toBe(false);
  });
});

describe('pilot-seller-allowlist.config', () => {
  it('defaults to off, parses allowlist mode, and normalizes KZ phones', () => {
    expect(parsePilotSellerAllowlistMode(undefined)).toBe('off');
    expect(parsePilotSellerAllowlistMode('')).toBe('off');
    expect(parsePilotSellerAllowlistMode('off')).toBe('off');
    expect(parsePilotSellerAllowlistMode('allowlist')).toBe('allowlist');
    // Unknown value fails closed to allowlist rather than silently opening.
    expect(parsePilotSellerAllowlistMode('invalid')).toBe('allowlist');

    const phones = parsePilotSellerEnvPhones('8 (700) 111-22-33, +77019998877');
    expect([...phones]).toEqual(['+77001112233', '+77019998877']);
    expect(() => parsePilotSellerEnvPhones('not-a-phone')).toThrow();
  });
});

describe('telegram-webhook-schema', () => {
  it('parses private /start token and contact updates and ignores non-private chats', () => {
    const start = parseTelegramWebhookUpdate({
      update_id: 1,
      message: {
        message_id: 10,
        from: { id: 5001, is_bot: false },
        chat: { id: 5001, type: 'private' },
        text: '/start abcdefghijklmnop123456',
      },
    });
    expect(start).toEqual({
      kind: 'start',
      telegramUserId: 5001,
      telegramChatId: 5001,
      token: 'abcdefghijklmnop123456',
    });

    const group = parseTelegramWebhookUpdate({
      update_id: 2,
      message: {
        message_id: 11,
        from: { id: 5001, is_bot: false },
        chat: { id: -999, type: 'group' },
        text: '/start abcdefghijklmnop123456',
      },
    });
    expect(group).toEqual({ kind: 'ignore' });

    const contact = parseTelegramWebhookUpdate({
      update_id: 3,
      message: {
        message_id: 12,
        from: { id: 5001, is_bot: false },
        chat: { id: 5001, type: 'private' },
        contact: { phone_number: '77001112233', first_name: 'A', user_id: 5001 },
      },
    });
    expect(contact).toEqual({
      kind: 'contact',
      telegramUserId: 5001,
      telegramChatId: 5001,
      contactUserId: 5001,
      phoneNumber: '77001112233',
    });
  });
});
