import {
  isLoopbackHost,
  isSellerTextInputEnabledFor,
  type TextInputUser,
} from '../../seller-text-input/seller-text-input.config';
import {
  sellerPhotoInputModes,
  type PhotoInputEnvironment,
  type SellerPhotoInputMode,
} from '../contracts/seller-photo-input.contract';

export const OCR_TIMEOUT_DEFAULT_MS = 60_000;
export const OCR_TIMEOUT_MAX_MS = 180_000;
export const OCR_API_KEY_MIN_LENGTH = 32;
export const OCR_CONCURRENCY_MAX = 4;

export type PhotoOcrConfig = {
  url: URL | null;
  apiKey: string | null;
  timeoutMs: number;
  concurrency: number;
};

const reported = new Set<string>();

function reportOnce(message: string) {
  if (reported.has(message)) return;
  reported.add(message);
  console.error(message);
}

function intSetting(raw: string | undefined, fallback: number, min: number, max: number): number | null {
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

// Contract §3.6. The reason names the broken rule, never a value (the URL and the key are deployment secrets).
// `real` is false for `fake`: it never calls the service, so the URL and the key are not read at all (a leftover
// value of a real setup must not switch `fake` off); only the timeout and concurrency bounds apply.
export function readPhotoOcrConfig(env: PhotoInputEnvironment = process.env, real = true): PhotoOcrConfig | { invalid: string } {
  let url: URL | null = null;
  if (real) {
    try {
      url = new URL(env.SELLER_PHOTO_OCR_URL ?? '');
    } catch {
      return { invalid: 'SELLER_PHOTO_OCR_URL must be an absolute http(s) URL' };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { invalid: 'SELLER_PHOTO_OCR_URL must use http or https' };
    if (url.username || url.password) return { invalid: 'SELLER_PHOTO_OCR_URL must not contain credentials' };
  }
  const loopback = url === null || isLoopbackHost(url.hostname);
  if (url && !loopback && url.protocol !== 'https:') return { invalid: 'a non-loopback SELLER_PHOTO_OCR_URL must use https' };
  const apiKey = real && env.SELLER_PHOTO_OCR_API_KEY ? env.SELLER_PHOTO_OCR_API_KEY : null;
  if (apiKey !== null && apiKey.length < OCR_API_KEY_MIN_LENGTH) {
    return { invalid: `SELLER_PHOTO_OCR_API_KEY must have at least ${OCR_API_KEY_MIN_LENGTH} characters` };
  }
  if (!loopback && apiKey === null) return { invalid: 'SELLER_PHOTO_OCR_API_KEY is required for a non-loopback SELLER_PHOTO_OCR_URL' };
  const timeoutMs = intSetting(env.SELLER_PHOTO_OCR_TIMEOUT_MS, OCR_TIMEOUT_DEFAULT_MS, 1_000, OCR_TIMEOUT_MAX_MS);
  if (timeoutMs === null) return { invalid: `SELLER_PHOTO_OCR_TIMEOUT_MS must be 1000–${OCR_TIMEOUT_MAX_MS}` };
  const concurrency = intSetting(env.SELLER_PHOTO_OCR_CONCURRENCY, 1, 1, OCR_CONCURRENCY_MAX);
  if (concurrency === null) return { invalid: `SELLER_PHOTO_OCR_CONCURRENCY must be 1–${OCR_CONCURRENCY_MAX}` };
  return { url, apiKey, timeoutMs, concurrency };
}

// `off` is the default (PROJECT_RULES §10.1). `fake` is deterministic recognition for tests and local demos; `real`
// calls the configured recognition service. An unknown value or an invalid `real` configuration is `off` with one log line.
export function readSellerPhotoInputMode(env: PhotoInputEnvironment = process.env): SellerPhotoInputMode {
  const raw = env.SELLER_PHOTO_INPUT;
  if (raw === undefined || raw === '') return 'off';
  if (!(sellerPhotoInputModes as readonly string[]).includes(raw)) {
    reportOnce('SELLER_PHOTO_INPUT must be one of: off, fake, real; photo input stays off');
    return 'off';
  }
  if (raw !== 'off') {
    const config = readPhotoOcrConfig(env, raw === 'real');
    if ('invalid' in config) {
      reportOnce(`Seller photo recognition configuration is invalid (${config.invalid}); photo input stays off`);
      return 'off';
    }
  }
  return raw as SellerPhotoInputMode;
}

export function readPhotoAllowlist(env: PhotoInputEnvironment = process.env): ReadonlySet<string> {
  return new Set((env.SELLER_PHOTO_INPUT_ALLOWLIST ?? '').split(',').map((item) => item.trim()).filter(Boolean));
}

// Photo is shown and accepted only when it is not `off`, the same user has text input (photo drafts go through it),
// and — when an allowlist is configured — the user ID or login phone (E.164) is on it.
export function isSellerPhotoInputEnabledFor(user: TextInputUser | null, env: PhotoInputEnvironment = process.env): boolean {
  if (!user || readSellerPhotoInputMode(env) === 'off') return false;
  if (!isSellerTextInputEnabledFor(user, env)) return false;
  const allowlist = readPhotoAllowlist(env);
  return allowlist.size === 0 || allowlist.has(user.id) || allowlist.has(user.phoneE164);
}

export function isPhotoInputAvailableForPhone(phoneE164: string, env: PhotoInputEnvironment = process.env): boolean {
  return isSellerPhotoInputEnabledFor({ id: '', phoneE164 }, env);
}
