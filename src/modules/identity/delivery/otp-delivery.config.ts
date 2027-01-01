import { timingSafeEqual } from 'node:crypto';
import type { Database } from '../../../db/client';
import { normalizeTelegramUsername } from '../../locations/details/telegram-username';
import { isLoopbackHost } from '../../seller-text-input/seller-text-input.config';
import { AuthError } from '../contracts/auth.contract';
import type { IdentityConfig } from '../config/identity.config';
import type { IdentityClock } from '../time/identity-clock';
import { createAutoCallSmsOtpDelivery, type AutoCallSmsDeliveryConfig } from './autocall-sms-otp-delivery';
import {
  testOtpDelivery,
  type OtpChannel,
  type OtpChannelsCapabilities,
  type OtpDelivery,
  type OtpDeliveryReceipt,
} from './otp-delivery';
import { createTelegramOtpDelivery } from './telegram-otp-delivery';

export type OtpDeliveryEnvironment = Readonly<Record<string, string | undefined>>;

export const TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH = 32;
const TELEGRAM_WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;
const DEFAULT_TELEGRAM_API_BASE_URL = 'https://api.telegram.org';

export const AUTOCALL_API_TOKEN_MIN_LENGTH = 16;
export const DEFAULT_AUTOCALL_API_BASE_URL = 'https://autocall.kz/api/v1';
export const DEFAULT_AUTOCALL_SMS_DAILY_CAP = 10;
export const MIN_AUTOCALL_SMS_DAILY_CAP = 1;
export const MAX_AUTOCALL_SMS_DAILY_CAP = 500;
export const DEFAULT_AUTOCALL_SMS_TOTAL_CAP = 60;
export const MIN_AUTOCALL_SMS_TOTAL_CAP = 1;
export const MAX_AUTOCALL_SMS_TOTAL_CAP = 5_000;
export const DEFAULT_AUTOCALL_SMS_TIMEOUT_MS = 8_000;
export const MIN_AUTOCALL_SMS_TIMEOUT_MS = 1_000;
export const MAX_AUTOCALL_SMS_TIMEOUT_MS = 15_000;
export const MAX_AUTOCALL_SMS_BRAND_LENGTH = 30;

export interface TelegramBotConfig {
  botToken: string;
  botUsername: string;
  webhookSecret: string;
  apiBaseUrl: URL;
}

export type AutoCallSmsConfig = AutoCallSmsDeliveryConfig;

export type ResolvedOtpDeliveryConfig =
  | { ok: true; mode: 'test' }
  | ({ ok: true; mode: 'telegram' } & TelegramBotConfig)
  | { ok: true; mode: 'sms'; sms: AutoCallSmsConfig }
  | { ok: true; mode: 'sms_telegram'; sms: AutoCallSmsConfig; telegram: TelegramBotConfig }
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
  | ({ ok: true } & TelegramBotConfig)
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

/**
 * Strictly pins production AutoCall URL to `https://autocall.kz/api/v1` (default port, exact path `/api/v1`,
 * zero credentials/query/hash). Loopback `http://127.0.0.1:<port>/api/v1` or `http://localhost:<port>/api/v1`
 * is accepted ONLY when `options.allowLoopbackMock === true` (requiring `AUTOCALL_ALLOW_LOOPBACK_MOCK=1`
 * AND `IDENTITY_COOKIE_SECURE=false`).
 */
export function validateAutoCallApiBaseUrl(
  raw: string | undefined,
  options: { allowLoopbackMock?: boolean } = {},
): URL | { invalid: string } {
  const value = (raw ?? '').trim();
  const target = value === '' ? DEFAULT_AUTOCALL_API_BASE_URL : value;
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { invalid: 'AUTOCALL_API_BASE_URL must be strictly https://autocall.kz/api/v1' };
  }
  if (url.username || url.password) {
    return { invalid: 'AUTOCALL_API_BASE_URL must not contain credentials' };
  }
  if (url.search || url.hash) {
    return { invalid: 'AUTOCALL_API_BASE_URL must not contain query parameters or fragments' };
  }

  const normalizedPath = url.pathname.replace(/\/+$/, '');
  if (normalizedPath !== '/api/v1') {
    return { invalid: 'AUTOCALL_API_BASE_URL path must be strictly /api/v1' };
  }

  if (url.protocol === 'https:' && url.hostname === 'autocall.kz' && url.port === '') {
    return new URL(DEFAULT_AUTOCALL_API_BASE_URL);
  }

  const isLoopbackHttp = url.protocol === 'http:'
    && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  if (isLoopbackHttp) {
    if (!options.allowLoopbackMock) {
      return {
        invalid: 'AUTOCALL_API_BASE_URL loopback mock is forbidden unless AUTOCALL_ALLOW_LOOPBACK_MOCK=1 and IDENTITY_COOKIE_SECURE=false',
      };
    }
    return new URL(`${url.origin}/api/v1`);
  }

  return { invalid: 'AUTOCALL_API_BASE_URL must be strictly https://autocall.kz/api/v1' };
}

function parseBoundedInteger(
  raw: string | undefined,
  defaultValue: number,
  min: number,
  max: number,
  name: string,
): { ok: true; value: number } | { ok: false; reason: string } {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return { ok: true, value: defaultValue };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, reason: `${name} must be an integer between ${min} and ${max}` };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return { ok: false, reason: `${name} must be an integer between ${min} and ${max}` };
  }
  return { ok: true, value: parsed };
}

export function validateAutoCallSmsConfig(
  env: OtpDeliveryEnvironment,
  options: { forbidLoopbackMock?: boolean } = {},
):
  | ({ ok: true } & AutoCallSmsConfig)
  | { ok: false; reason: string } {
  const apiToken = (env.AUTOCALL_API_TOKEN ?? '').trim();
  if (!apiToken || /\s/.test(apiToken) || apiToken.length < AUTOCALL_API_TOKEN_MIN_LENGTH) {
    return {
      ok: false,
      reason: `AUTOCALL_API_TOKEN is required (at least ${AUTOCALL_API_TOKEN_MIN_LENGTH} non-whitespace characters)`,
    };
  }

  const cookieSecure = resolveCookieSecure(env);
  if (cookieSecure === null) {
    return { ok: false, reason: 'IDENTITY_COOKIE_SECURE must be true or false' };
  }
  const allowLoopbackMock = !options.forbidLoopbackMock
    && cookieSecure === false
    && (env.AUTOCALL_ALLOW_LOOPBACK_MOCK ?? '').trim() === '1';

  const apiBaseUrl = validateAutoCallApiBaseUrl(env.AUTOCALL_API_BASE_URL, { allowLoopbackMock });
  if ('invalid' in apiBaseUrl) {
    return { ok: false, reason: apiBaseUrl.invalid };
  }

  const rawBrand = (env.AUTOCALL_SMS_BRAND ?? '').trim();
  if (rawBrand.length > MAX_AUTOCALL_SMS_BRAND_LENGTH || /[\r\n\t\0]/.test(rawBrand)) {
    return {
      ok: false,
      reason: `AUTOCALL_SMS_BRAND must be at most ${MAX_AUTOCALL_SMS_BRAND_LENGTH} single-line characters`,
    };
  }

  const dailyCap = parseBoundedInteger(
    env.AUTOCALL_SMS_DAILY_CAP,
    DEFAULT_AUTOCALL_SMS_DAILY_CAP,
    MIN_AUTOCALL_SMS_DAILY_CAP,
    MAX_AUTOCALL_SMS_DAILY_CAP,
    'AUTOCALL_SMS_DAILY_CAP',
  );
  if (!dailyCap.ok) return dailyCap;

  const totalCap = parseBoundedInteger(
    env.AUTOCALL_SMS_TOTAL_CAP,
    DEFAULT_AUTOCALL_SMS_TOTAL_CAP,
    MIN_AUTOCALL_SMS_TOTAL_CAP,
    MAX_AUTOCALL_SMS_TOTAL_CAP,
    'AUTOCALL_SMS_TOTAL_CAP',
  );
  if (!totalCap.ok) return totalCap;

  if (totalCap.value < dailyCap.value) {
    return {
      ok: false,
      reason: 'AUTOCALL_SMS_TOTAL_CAP must be greater than or equal to AUTOCALL_SMS_DAILY_CAP',
    };
  }

  const timeoutMs = parseBoundedInteger(
    env.AUTOCALL_SMS_TIMEOUT_MS,
    DEFAULT_AUTOCALL_SMS_TIMEOUT_MS,
    MIN_AUTOCALL_SMS_TIMEOUT_MS,
    MAX_AUTOCALL_SMS_TIMEOUT_MS,
    'AUTOCALL_SMS_TIMEOUT_MS',
  );
  if (!timeoutMs.ok) return timeoutMs;

  return {
    ok: true,
    apiToken,
    apiBaseUrl,
    ...(rawBrand ? { brand: rawBrand } : {}),
    dailyCap: dailyCap.value,
    totalCap: totalCap.value,
    timeoutMs: timeoutMs.value,
  };
}

export function readOtpDeliveryConfig(env: OtpDeliveryEnvironment = process.env): ResolvedOtpDeliveryConfig {
  const cookieSecure = resolveCookieSecure(env);
  if (cookieSecure === null) {
    return { ok: false, reason: 'IDENTITY_COOKIE_SECURE must be true or false' };
  }

  const rawMode = (env.OTP_DELIVERY_MODE ?? '').trim().toLowerCase();
  const isProd = env.NODE_ENV === 'production';
  const mode = rawMode === '' ? (isProd ? 'telegram' : 'test') : rawMode;

  if (mode !== 'telegram' && mode !== 'test' && mode !== 'sms' && mode !== 'sms_telegram') {
    return { ok: false, reason: 'OTP_DELIVERY_MODE must be telegram, sms, sms_telegram, or test' };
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

  if (mode === 'telegram') {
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

  const sms = validateAutoCallSmsConfig(env);
  if (!sms.ok) return sms;

  const smsConfig: AutoCallSmsConfig = {
    apiToken: sms.apiToken,
    apiBaseUrl: sms.apiBaseUrl,
    ...(sms.brand ? { brand: sms.brand } : {}),
    dailyCap: sms.dailyCap,
    totalCap: sms.totalCap,
    timeoutMs: sms.timeoutMs,
  };

  if (mode === 'sms') {
    return { ok: true, mode: 'sms', sms: smsConfig };
  }

  const telegram = validateTelegramBotConfig(env);
  if (!telegram.ok) return telegram;
  return {
    ok: true,
    mode: 'sms_telegram',
    sms: smsConfig,
    telegram: {
      botToken: telegram.botToken,
      botUsername: telegram.botUsername,
      webhookSecret: telegram.webhookSecret,
      apiBaseUrl: telegram.apiBaseUrl,
    },
  };
}

/**
 * Non-secret runtime channel capability summary for UI clients.
 * Returns null fail-closed when OTP delivery config is invalid.
 */
export function readOtpChannelsCapabilities(
  env: OtpDeliveryEnvironment = process.env,
): OtpChannelsCapabilities | null {
  const config = readOtpDeliveryConfig(env);
  if (!config.ok) return null;
  if (config.mode === 'test') return { primary: 'test', fallback: null };
  if (config.mode === 'telegram') return { primary: 'telegram', fallback: null };
  if (config.mode === 'sms') return { primary: 'sms', fallback: null };
  return { primary: 'sms', fallback: 'telegram' };
}

/**
 * Resolves the Telegram Bot runtime config independently of whether OTP primary is SMS or Telegram,
 * so Seller Telegram contact linking & webhook stay active in `sms` and `sms_telegram` modes
 * whenever valid Telegram bot credentials are configured, while staying disabled in `test` mode.
 */
export function readTelegramBotRuntimeConfig(
  env: OtpDeliveryEnvironment = process.env,
): TelegramBotConfig | null {
  const config = readOtpDeliveryConfig(env);
  if (!config.ok || config.mode === 'test') return null;
  if (config.mode === 'telegram') {
    return {
      botToken: config.botToken,
      botUsername: config.botUsername,
      webhookSecret: config.webhookSecret,
      apiBaseUrl: config.apiBaseUrl,
    };
  }
  if (config.mode === 'sms_telegram') {
    return config.telegram;
  }
  const telegram = validateTelegramBotConfig(env);
  if (!telegram.ok) return null;
  return {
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
  channel?: OtpChannel;
  fetchImpl?: typeof fetch;
} = {}): OtpDelivery<OtpDeliveryReceipt> {
  const config = readOtpDeliveryConfig(options.env ?? process.env);
  if (!config.ok) {
    reportOnce(config.reason);
    throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
  }

  if (config.mode === 'test') {
    return testOtpDelivery;
  }

  if (config.mode === 'telegram') {
    if (options.channel === 'sms') {
      throw new AuthError('INVALID_AUTH_REQUEST', 400, 'Этот способ получения кода недоступен.');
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

  if (config.mode === 'sms') {
    if (options.channel === 'telegram') {
      throw new AuthError('INVALID_AUTH_REQUEST', 400, 'Этот способ получения кода недоступен.');
    }
    return createAutoCallSmsOtpDelivery(config.sms, {
      database: options.database,
      clock: options.clock,
      fetchImpl: options.fetchImpl,
    });
  }

  // mode === 'sms_telegram': SMS is primary by default; Telegram is explicit reserve only.
  if (options.channel === 'telegram') {
    return createTelegramOtpDelivery(
      {
        botToken: config.telegram.botToken,
        botUsername: config.telegram.botUsername,
        apiBaseUrl: config.telegram.apiBaseUrl,
      },
      {
        database: options.database,
        clock: options.clock,
        identityConfig: options.identityConfig,
      },
    );
  }

  return createAutoCallSmsOtpDelivery(config.sms, {
    database: options.database,
    clock: options.clock,
    fetchImpl: options.fetchImpl,
  });
}
