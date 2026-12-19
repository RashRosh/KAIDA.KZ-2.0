import { timingSafeEqual } from 'node:crypto';
import type { Database } from '../../../db/client';
import { normalizeTelegramUsername } from '../../locations/details/telegram-username';
import { isLoopbackHost } from '../../seller-text-input/seller-text-input.config';
import { AuthError } from '../contracts/auth.contract';
import type { IdentityConfig } from '../config/identity.config';
import type { IdentityClock } from '../time/identity-clock';
import { testOtpDelivery, type OtpDelivery, type OtpDeliveryReceipt } from './otp-delivery';
import { createTelegramOtpDelivery } from './telegram-otp-delivery';

export type OtpDeliveryEnvironment = Readonly<Record<string, string | undefined>>;

export const TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH = 32;
const TELEGRAM_WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;
const DEFAULT_TELEGRAM_API_BASE_URL = 'https://api.telegram.org';

export type ResolvedOtpDeliveryConfig =
  | { ok: true; mode: 'test' }
  | {
      ok: true;
      mode: 'telegram';
      botToken: string;
      botUsername: string;
      webhookSecret: string;
      apiBaseUrl: URL;
    }
  | { ok: false; reason: string };

const reportedReasons = new Set<string>();

function reportOnce(reason: string): void {
  if (reportedReasons.has(reason)) return;
  reportedReasons.add(reason);
  console.error(`OTP delivery configuration rejected: ${reason}`);
}

function resolveCookieSecure(env: OtpDeliveryEnvironment): boolean | null {
  const raw = env.IDENTITY_COOKIE_SECURE;
  if (raw === undefined || raw === '') return env.NODE_ENV === 'production';
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return null;
}

export function validateTelegramApiBaseUrl(raw: string | undefined): URL | { invalid: string } {
  const value = (raw ?? '').trim();
  const target = value === '' ? DEFAULT_TELEGRAM_API_BASE_URL : value;
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { invalid: 'TELEGRAM_API_BASE_URL must be an absolute http(s) URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { invalid: 'TELEGRAM_API_BASE_URL must use http or https' };
  }
  if (url.username || url.password) {
    return { invalid: 'TELEGRAM_API_BASE_URL must not contain credentials' };
  }
  if (!isLoopbackHost(url.hostname) && url.protocol !== 'https:') {
    return { invalid: 'non-loopback TELEGRAM_API_BASE_URL must use https' };
  }
  return url;
}

export function validateTelegramBotConfig(env: OtpDeliveryEnvironment):
  | { ok: true; botToken: string; botUsername: string; webhookSecret: string; apiBaseUrl: URL }
  | { ok: false; reason: string } {
  const botToken = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!botToken || /\s/.test(botToken) || botToken.length < 10) {
    return { ok: false, reason: 'TELEGRAM_BOT_TOKEN is required and must not contain whitespace' };
  }
  let botUsername: string | null;
  try {
    botUsername = normalizeTelegramUsername(env.TELEGRAM_BOT_USERNAME);
  } catch {
    return { ok: false, reason: 'TELEGRAM_BOT_USERNAME must be a valid Telegram username' };
  }
  if (!botUsername) {
    return { ok: false, reason: 'TELEGRAM_BOT_USERNAME is required' };
  }
  const webhookSecret = env.TELEGRAM_BOT_WEBHOOK_SECRET ?? '';
  if (!TELEGRAM_WEBHOOK_SECRET_PATTERN.test(webhookSecret)) {
    return { ok: false, reason: `TELEGRAM_BOT_WEBHOOK_SECRET must be ${TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH}-256 URL-safe characters` };
  }
  const apiBaseUrl = validateTelegramApiBaseUrl(env.TELEGRAM_API_BASE_URL);
  if ('invalid' in apiBaseUrl) {
    return { ok: false, reason: apiBaseUrl.invalid };
  }
  return { ok: true, botToken, botUsername, webhookSecret, apiBaseUrl };
}

export function readOtpDeliveryConfig(env: OtpDeliveryEnvironment = process.env): ResolvedOtpDeliveryConfig {
  const cookieSecure = resolveCookieSecure(env);
  if (cookieSecure === null) {
    return { ok: false, reason: 'IDENTITY_COOKIE_SECURE must be true or false' };
  }

  const rawMode = (env.OTP_DELIVERY_MODE ?? '').trim().toLowerCase();
  const isProd = env.NODE_ENV === 'production';
  const mode = rawMode === '' ? (isProd ? 'telegram' : 'test') : rawMode;

  if (mode !== 'telegram' && mode !== 'test') {
    return { ok: false, reason: 'OTP_DELIVERY_MODE must be telegram or test' };
  }

  if (mode === 'test') {
    if (cookieSecure) {
      return { ok: false, reason: 'OTP_DELIVERY_MODE=test is forbidden when IDENTITY_COOKIE_SECURE is true' };
    }
    if (isProd) {
      const localBuildOptIn = env.OTP_DELIVERY_MODE === 'test'
        && env.OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD === '1'
        && env.IDENTITY_COOKIE_SECURE === 'false';
      if (!localBuildOptIn) {
        return { ok: false, reason: 'OTP_DELIVERY_MODE=test in production requires local-build E2E opt-in with IDENTITY_COOKIE_SECURE=false' };
      }
    }
    return { ok: true, mode: 'test' };
  }

  const telegram = validateTelegramBotConfig(env);
  if (!telegram.ok) return telegram;
  return {
    ok: true,
    mode: 'telegram',
    botToken: telegram.botToken,
    botUsername: telegram.botUsername,
    webhookSecret: telegram.webhookSecret,
    apiBaseUrl: telegram.apiBaseUrl,
  };
}

export function verifyTelegramWebhookSecret(headerValue: string | null, expectedSecret: string): boolean {
  if (!headerValue || !expectedSecret) return false;
  const actual = Buffer.from(headerValue, 'utf8');
  const expected = Buffer.from(expectedSecret, 'utf8');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function resolveOtpDelivery(options: {
  env?: OtpDeliveryEnvironment;
  database?: Database;
  clock?: IdentityClock;
  identityConfig?: IdentityConfig;
} = {}): OtpDelivery<OtpDeliveryReceipt> {
  const config = readOtpDeliveryConfig(options.env ?? process.env);
  if (!config.ok) {
    reportOnce(config.reason);
    throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
  }
  if (config.mode === 'test') {
    return testOtpDelivery;
  }
  return createTelegramOtpDelivery(
    {
      botToken: config.botToken,
      botUsername: config.botUsername,
      apiBaseUrl: config.apiBaseUrl,
    },
    {
      database: options.database,
      clock: options.clock,
      identityConfig: options.identityConfig,
    },
  );
}
