import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

// P3 (pilot-perimeter-retention, O-ABUSE 1A): zero-dependency, bounded-memory in-memory HMAC-IP rate limiter
// for public POST endpoints and GET /api/search event writes behind the isolated Caddy VPS perimeter.
// Raw client IPs are never stored in memory, never returned in responses, and never logged.

export type PublicRateLimitScope =
  | 'search-post'
  | 'search-get'
  | 'search-get-event'
  | 'nearby-post'
  | 'offer-route-get'
  | 'report-context-get'
  | 'action-events-post'
  | 'visit-outcome-cookieless'
  | 'visit-outcome-guest'
  | 'visit-outcome-user'
  | 'catalog-suggestions';

export type PublicRateLimitRule = Readonly<{
  limit: number;
  windowMs: number;
}>;

export const PUBLIC_RATE_LIMIT_MAX_BUCKETS = 10_000;

export const PUBLIC_RATE_LIMIT_RULES: Readonly<Record<PublicRateLimitScope, PublicRateLimitRule>> = {
  'search-post': { limit: 60, windowMs: 60_000 },
  'search-get': { limit: 120, windowMs: 60_000 },
  'search-get-event': { limit: 30, windowMs: 60_000 },
  'nearby-post': { limit: 60, windowMs: 60_000 },
  'offer-route-get': { limit: 60, windowMs: 60_000 },
  'report-context-get': { limit: 60, windowMs: 60_000 },
  'action-events-post': { limit: 40, windowMs: 60_000 },
  'visit-outcome-cookieless': { limit: 3, windowMs: 15 * 60_000 },
  'visit-outcome-guest': { limit: 15, windowMs: 15 * 60_000 },
  'visit-outcome-user': { limit: 30, windowMs: 15 * 60_000 },
  'catalog-suggestions': { limit: 120, windowMs: 60_000 },
};

export type PublicRateLimitDecision =
  | { allowed: true }
  | { allowed: false; status: 429; code: 'RATE_LIMITED'; retryAfterSeconds: number }
  | { allowed: false; status: 503; code: 'RATE_LIMIT_UNAVAILABLE'; retryAfterSeconds: number };

type Bucket = {
  count: number;
  resetAt: number;
};

type EnvRecord = Readonly<Record<string, string | undefined>>;

const FALLBACK_MISSING_IP = 'missing-ip';
const MIN_SECRET_HEX_LENGTH = 64; // 32 bytes

export function normalizePublicClientIp(raw: string | null | undefined): string {
  if (!raw || raw !== raw.trim() || /[,\s%\[\]]/.test(raw)) return FALLBACK_MISSING_IP;
  const family = isIP(raw);
  if (family === 0) return FALLBACK_MISSING_IP;
  if (family === 4) return raw;
  try {
    const canonical = new URL(`http://[${raw}]/`).hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
    if (!mapped) return canonical;
    const hi = parseInt(mapped[1]!, 16);
    const lo = parseInt(mapped[2]!, 16);
    return `${hi >>> 8}.${hi & 255}.${lo >>> 8}.${lo & 255}`;
  } catch {
    return FALLBACK_MISSING_IP;
  }
}

function parseHmacSecret(env: EnvRecord): Buffer | null {
  const hex = (env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX ?? '').trim();
  if (hex.length < MIN_SECRET_HEX_LENGTH || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  return Buffer.from(hex, 'hex');
}

export type PublicRateLimiter = {
  consume: (
    scope: PublicRateLimitScope,
    rawClientIp: string | null | undefined,
    env?: EnvRecord,
  ) => PublicRateLimitDecision;
  reset: () => void;
  size: () => number;
  inspectKeys: () => readonly string[];
};

export function createPublicRateLimiter(options: {
  maxBuckets?: number;
  now?: () => number;
} = {}): PublicRateLimiter {
  const maxBuckets = Math.max(1, options.maxBuckets ?? PUBLIC_RATE_LIMIT_MAX_BUCKETS);
  const clock = options.now ?? (() => Date.now());
  const buckets = new Map<string, Bucket>();

  function sweepExpired(nowMs: number): void {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= nowMs) {
        buckets.delete(key);
      }
    }
  }

  function consume(
    scope: PublicRateLimitScope,
    rawClientIp: string | null | undefined,
    env: EnvRecord = process.env,
  ): PublicRateLimitDecision {
    const mode = (env.PUBLIC_RATE_LIMIT_MODE ?? 'off').trim();
    if (mode === '' || mode === 'off') {
      return { allowed: true };
    }
    if (mode !== 'trusted-proxy') {
      return { allowed: false, status: 503, code: 'RATE_LIMIT_UNAVAILABLE', retryAfterSeconds: 60 };
    }

    const secret = parseHmacSecret(env);
    if (!secret) {
      return { allowed: false, status: 503, code: 'RATE_LIMIT_UNAVAILABLE', retryAfterSeconds: 60 };
    }

    const rule = PUBLIC_RATE_LIMIT_RULES[scope];
    const sourceId = normalizePublicClientIp(rawClientIp);
    const key = createHmac('sha256', secret)
      .update(`kaida-public-rl-v1\0${scope}\0${sourceId}`)
      .digest('hex');

    const nowMs = clock();
    const existing = buckets.get(key);
    if (existing) {
      if (existing.resetAt <= nowMs) {
        buckets.delete(key);
      } else if (existing.count >= rule.limit) {
        // Refresh insertion order on 429 too so actively attacking IPs stay hot and are not evicted first.
        buckets.delete(key);
        buckets.set(key, existing);
        const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
        return { allowed: false, status: 429, code: 'RATE_LIMITED', retryAfterSeconds };
      } else {
        // Refresh insertion order so active buckets are kept behind stale ones on eviction.
        buckets.delete(key);
        buckets.set(key, { count: existing.count + 1, resetAt: existing.resetAt });
        return { allowed: true };
      }
    }

    if (buckets.size >= maxBuckets) {
      sweepExpired(nowMs);
      while (buckets.size >= maxBuckets) {
        let victimKey: string | undefined;
        for (const [candidateKey, candidate] of buckets) {
          if (candidate.count === 1) {
            victimKey = candidateKey;
            break;
          }
        }
        if (victimKey === undefined) {
          victimKey = buckets.keys().next().value;
        }
        if (victimKey === undefined) break;
        buckets.delete(victimKey);
      }
    }

    buckets.set(key, { count: 1, resetAt: nowMs + rule.windowMs });
    return { allowed: true };
  }

  return {
    consume,
    reset: () => { buckets.clear(); },
    size: () => buckets.size,
    inspectKeys: () => Array.from(buckets.keys()),
  };
}

const defaultLimiter = createPublicRateLimiter();

export function consumePublicRateLimit(
  request: Request,
  scope: PublicRateLimitScope,
  env: EnvRecord = process.env,
): PublicRateLimitDecision {
  return defaultLimiter.consume(scope, request.headers.get('x-kaida-client-ip'), env);
}

export function resetPublicRateLimiter(): void {
  defaultLimiter.reset();
}
