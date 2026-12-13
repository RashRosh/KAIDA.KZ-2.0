import {
  isLoopbackHost,
  isSellerTextInputEnabledFor,
  type TextInputUser,
} from '../../seller-text-input/seller-text-input.config';
import {
  sellerVoiceInputModes,
  type SellerVoiceInputMode,
  type VoiceInputEnvironment,
} from '../contracts/seller-voice-input.contract';

export const STT_TIMEOUT_DEFAULT_MS = 60_000;
export const STT_TIMEOUT_MAX_MS = 180_000;
export const STT_API_KEY_MIN_LENGTH = 32;
export const STT_CONCURRENCY_MAX = 4;

export type VoiceSttConfig = {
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

// Contract §4.6. The reason names the broken rule, never a value (the URL and the key are deployment secrets).
// `requireUrl` is false for `fake`, which only needs the timeout and concurrency bounds.
export function readVoiceSttConfig(env: VoiceInputEnvironment = process.env, requireUrl = true): VoiceSttConfig | { invalid: string } {
  let url: URL | null = null;
  const rawUrl = env.SELLER_VOICE_STT_URL;
  if (requireUrl || rawUrl) {
    try {
      url = new URL(rawUrl ?? '');
    } catch {
      return { invalid: 'SELLER_VOICE_STT_URL must be an absolute http(s) URL' };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { invalid: 'SELLER_VOICE_STT_URL must use http or https' };
    if (url.username || url.password) return { invalid: 'SELLER_VOICE_STT_URL must not contain credentials' };
  }
  const loopback = url === null || isLoopbackHost(url.hostname);
  if (url && !loopback && url.protocol !== 'https:') return { invalid: 'a non-loopback SELLER_VOICE_STT_URL must use https' };
  const apiKey = env.SELLER_VOICE_STT_API_KEY ? env.SELLER_VOICE_STT_API_KEY : null;
  if (apiKey !== null && apiKey.length < STT_API_KEY_MIN_LENGTH) {
    return { invalid: `SELLER_VOICE_STT_API_KEY must have at least ${STT_API_KEY_MIN_LENGTH} characters` };
  }
  if (!loopback && apiKey === null) return { invalid: 'SELLER_VOICE_STT_API_KEY is required for a non-loopback SELLER_VOICE_STT_URL' };
  const timeoutMs = intSetting(env.SELLER_VOICE_STT_TIMEOUT_MS, STT_TIMEOUT_DEFAULT_MS, 1_000, STT_TIMEOUT_MAX_MS);
  if (timeoutMs === null) return { invalid: `SELLER_VOICE_STT_TIMEOUT_MS must be 1000–${STT_TIMEOUT_MAX_MS}` };
  const concurrency = intSetting(env.SELLER_VOICE_STT_CONCURRENCY, 1, 1, STT_CONCURRENCY_MAX);
  if (concurrency === null) return { invalid: `SELLER_VOICE_STT_CONCURRENCY must be 1–${STT_CONCURRENCY_MAX}` };
  return { url, apiKey, timeoutMs, concurrency };
}

// `off` is the default (PROJECT_RULES §10.1). `fake` is deterministic recognition for tests and local demos; `real`
// calls the configured STT service. An unknown value or an invalid `real` configuration is `off` with one log line.
export function readSellerVoiceInputMode(env: VoiceInputEnvironment = process.env): SellerVoiceInputMode {
  const raw = env.SELLER_VOICE_INPUT;
  if (raw === undefined || raw === '') return 'off';
  if (!(sellerVoiceInputModes as readonly string[]).includes(raw)) {
    reportOnce('SELLER_VOICE_INPUT must be one of: off, fake, real; voice input stays off');
    return 'off';
  }
  if (raw !== 'off') {
    const config = readVoiceSttConfig(env, raw === 'real');
    if ('invalid' in config) {
      reportOnce(`Seller voice STT configuration is invalid (${config.invalid}); voice input stays off`);
      return 'off';
    }
  }
  return raw as SellerVoiceInputMode;
}

export function readVoiceAllowlist(env: VoiceInputEnvironment = process.env): ReadonlySet<string> {
  return new Set((env.SELLER_VOICE_INPUT_ALLOWLIST ?? '').split(',').map((item) => item.trim()).filter(Boolean));
}

// Voice is shown and accepted only when it is not `off`, the same user has text input (voice drafts go through it),
// and — when an allowlist is configured — the user ID or login phone (E.164) is on it.
export function isSellerVoiceInputEnabledFor(user: TextInputUser | null, env: VoiceInputEnvironment = process.env): boolean {
  if (!user || readSellerVoiceInputMode(env) === 'off') return false;
  if (!isSellerTextInputEnabledFor(user, env)) return false;
  const allowlist = readVoiceAllowlist(env);
  return allowlist.size === 0 || allowlist.has(user.id) || allowlist.has(user.phoneE164);
}

export function isVoiceInputAvailableForPhone(phoneE164: string, env: VoiceInputEnvironment = process.env): boolean {
  return isSellerVoiceInputEnabledFor({ id: '', phoneE164 }, env);
}
