import { describe, expect, it } from 'vitest';
import {
  createPublicRateLimiter,
  normalizePublicClientIp,
  PUBLIC_RATE_LIMIT_MAX_BUCKETS,
  PUBLIC_RATE_LIMIT_RULES,
} from '../../src/modules/perimeter/public-rate-limit';

const VALID_SECRET = 'c'.repeat(64);
const TRUSTED_ENV = {
  PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy',
  IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: VALID_SECRET,
};

describe('P3 public rate limiter (HMAC-IP, zero-dep, bounded memory)', () => {
  it('defaults to off and allows unlimited requests when PUBLIC_RATE_LIMIT_MODE is unset or off', () => {
    const limiter = createPublicRateLimiter();
    for (let i = 0; i < 100; i += 1) {
      expect(limiter.consume('search-post', '198.51.100.1', {})).toEqual({ allowed: true });
      expect(limiter.consume('search-post', '198.51.100.1', { PUBLIC_RATE_LIMIT_MODE: 'off' })).toEqual({ allowed: true });
    }
    expect(limiter.size()).toBe(0);
  });

  it('fails closed (503) in trusted-proxy mode when HMAC secret is missing, short (<32 bytes), or non-hex', () => {
    const limiter = createPublicRateLimiter();
    for (const env of [
      { PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy' },
      { PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy', IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: '' },
      { PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy', IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: 'a'.repeat(62) },
      { PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy', IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: 'z'.repeat(64) },
      { PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy', IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: 'a'.repeat(65) },
      { PUBLIC_RATE_LIMIT_MODE: 'unknown-mode', IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: VALID_SECRET },
    ]) {
      const decision = limiter.consume('search-post', '198.51.100.10', env);
      expect(decision.allowed).toBe(false);
      if (!decision.allowed) {
        expect(decision.status).toBe(503);
        expect(decision.code).toBe('RATE_LIMIT_UNAVAILABLE');
        expect(JSON.stringify(decision)).not.toContain('198.51.100.10');
      }
    }
  });

  it('enforces exact contract thresholds, returns Retry-After, and resets after window expiry', () => {
    let nowMs = 1_700_000_000_000;
    const limiter = createPublicRateLimiter({ now: () => nowMs });
    const rule = PUBLIC_RATE_LIMIT_RULES['visit-outcome-guest'];
    expect(rule).toEqual({ limit: 15, windowMs: 15 * 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['visit-outcome-user']).toEqual({ limit: 30, windowMs: 15 * 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['search-post']).toEqual({ limit: 60, windowMs: 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['search-get-event']).toEqual({ limit: 30, windowMs: 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['action-events-post']).toEqual({ limit: 40, windowMs: 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['catalog-suggestions']).toEqual({ limit: 120, windowMs: 60_000 });

    for (let i = 0; i < rule.limit; i += 1) {
      expect(limiter.consume('visit-outcome-guest', '203.0.113.5', TRUSTED_ENV)).toEqual({ allowed: true });
    }
    nowMs += 10_000;
    const blocked = limiter.consume('visit-outcome-guest', '203.0.113.5', TRUSTED_ENV);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.status).toBe(429);
      expect(blocked.code).toBe('RATE_LIMITED');
      expect(blocked.retryAfterSeconds).toBe(890);
      expect(JSON.stringify(blocked)).not.toContain('203.0.113.5');
    }

    // Different scope is independent for the same IP
    expect(limiter.consume('search-post', '203.0.113.5', TRUSTED_ENV)).toEqual({ allowed: true });

    // After window elapses, requests are admitted again
    nowMs += rule.windowMs;
    expect(limiter.consume('visit-outcome-guest', '203.0.113.5', TRUSTED_ENV)).toEqual({ allowed: true });
  });

  it('normalizes IPv4 and IPv4-mapped IPv6 into the same HMAC bucket and never stores raw IPs', () => {
    expect(normalizePublicClientIp('198.51.100.7')).toBe('198.51.100.7');
    expect(normalizePublicClientIp('::ffff:198.51.100.7')).toBe('198.51.100.7');
    expect(normalizePublicClientIp('::ffff:c633:6407')).toBe('198.51.100.7');
    expect(normalizePublicClientIp('2001:0db8:0000::1')).toBe('2001:db8::1');
    expect(normalizePublicClientIp(undefined)).toBe('missing-ip');
    expect(normalizePublicClientIp(' 198.51.100.7 ')).toBe('missing-ip');
    expect(normalizePublicClientIp('198.51.100.7, 10.0.0.1')).toBe('missing-ip');
    expect(normalizePublicClientIp('not-an-ip')).toBe('missing-ip');

    const limiter = createPublicRateLimiter();
    for (let i = 0; i < 15; i += 1) {
      const ip = i % 2 === 0 ? '198.51.100.7' : '::ffff:198.51.100.7';
      expect(limiter.consume('visit-outcome-guest', ip, TRUSTED_ENV)).toEqual({ allowed: true });
    }
    const blocked = limiter.consume('visit-outcome-guest', '::ffff:c633:6407', TRUSTED_ENV);
    expect(blocked.allowed).toBe(false);
    expect(limiter.size()).toBe(1);
    for (const key of limiter.inspectKeys()) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(key).not.toContain('198.51.100.7');
      expect(key).not.toContain(VALID_SECRET);
    }
  });

  it('uses shared conservative missing-ip fallback bucket when X-Kaida-Client-IP is absent or malformed', () => {
    const limiter = createPublicRateLimiter();
    for (let i = 0; i < 15; i += 1) {
      expect(limiter.consume('visit-outcome-guest', i % 2 === 0 ? undefined : 'spoof, 1.2.3.4', TRUSTED_ENV)).toEqual({ allowed: true });
    }
    const blocked = limiter.consume('visit-outcome-guest', '', TRUSTED_ENV);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.status).toBe(429);
    expect(limiter.size()).toBe(1);
  });

  it('bounds memory strictly to maxBuckets (default 10_000) by sweeping expired entries and evicting oldest', () => {
    expect(PUBLIC_RATE_LIMIT_MAX_BUCKETS).toBe(10_000);
    let nowMs = 1_700_000_000_000;
    const limiter = createPublicRateLimiter({ maxBuckets: 5, now: () => nowMs });

    for (let i = 1; i <= 5; i += 1) {
      expect(limiter.consume('search-post', `198.51.100.${i}`, TRUSTED_ENV)).toEqual({ allowed: true });
    }
    expect(limiter.size()).toBe(5);

    // Adding more unique IPs while windows are active evicts oldest and never exceeds maxBuckets
    for (let i = 6; i <= 12; i += 1) {
      expect(limiter.consume('search-post', `198.51.100.${i}`, TRUSTED_ENV)).toEqual({ allowed: true });
      expect(limiter.size()).toBeLessThanOrEqual(5);
    }

    // Expired entries are swept first before active eviction
    nowMs += 61_000;
    expect(limiter.consume('search-post', '198.51.100.99', TRUSTED_ENV)).toEqual({ allowed: true });
    expect(limiter.size()).toBe(1);
  });

  it('enforces the B-FUZZY-SUGGEST catalog-suggestions scope (120 / 60s) without storing raw IPs', () => {
    let nowMs = 1_700_000_000_000;
    const limiter = createPublicRateLimiter({ now: () => nowMs });
    for (let i = 0; i < 120; i += 1) {
      expect(limiter.consume('catalog-suggestions', '198.51.100.42', TRUSTED_ENV)).toEqual({ allowed: true });
    }
    const blocked = limiter.consume('catalog-suggestions', '198.51.100.42', TRUSTED_ENV);
    expect(blocked).toEqual({ allowed: false, status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 60 });
    expect(JSON.stringify(blocked)).not.toContain('198.51.100.42');
    for (const key of limiter.inspectKeys()) {
      expect(key).not.toContain('198.51.100.42');
    }
    // Unrelated scope still admitted for the same IP
    expect(limiter.consume('search-post', '198.51.100.42', TRUSTED_ENV)).toEqual({ allowed: true });
    // Allowed again after 60s
    nowMs += 60_000;
    expect(limiter.consume('catalog-suggestions', '198.51.100.42', TRUSTED_ENV)).toEqual({ allowed: true });
  });
});
