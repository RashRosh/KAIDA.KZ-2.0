import { describe, expect, it } from 'vitest';
import { createPublicRateLimiter, PUBLIC_RATE_LIMIT_RULES } from '@/modules/perimeter/public-rate-limit';

const ENV = {
  PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy',
  IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: 'a'.repeat(64),
};

describe('public-rate-limit PH4 scopes and 429 LRU retention', () => {
  it('defines all PH4 public rate-limit scopes with contract thresholds', () => {
    expect(PUBLIC_RATE_LIMIT_RULES['nearby-post']).toEqual({ limit: 60, windowMs: 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['search-get']).toEqual({ limit: 120, windowMs: 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['offer-route-get']).toEqual({ limit: 60, windowMs: 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['report-context-get']).toEqual({ limit: 60, windowMs: 60_000 });
    expect(PUBLIC_RATE_LIMIT_RULES['visit-outcome-cookieless']).toEqual({ limit: 3, windowMs: 15 * 60_000 });
  });

  it('keeps an actively 429-throttled IP in memory instead of evicting and resetting it when one-shot keys arrive', () => {
    const nowMs = 1_700_000_000_000;
    const limiter = createPublicRateLimiter({ maxBuckets: 3, now: () => nowMs });

    // Attacker IP hits the 3-request cookieless ceiling and gets 429.
    expect(limiter.consume('visit-outcome-cookieless', '203.0.113.10', ENV).allowed).toBe(true);
    expect(limiter.consume('visit-outcome-cookieless', '203.0.113.10', ENV).allowed).toBe(true);
    expect(limiter.consume('visit-outcome-cookieless', '203.0.113.10', ENV).allowed).toBe(true);
    expect(limiter.consume('visit-outcome-cookieless', '203.0.113.10', ENV).allowed).toBe(false);

    // Fill remaining 2 slots with one-shot visitors.
    expect(limiter.consume('visit-outcome-cookieless', '198.51.100.1', ENV).allowed).toBe(true);
    expect(limiter.consume('visit-outcome-cookieless', '198.51.100.2', ENV).allowed).toBe(true);

    // Attacker retries (still 429) — must refresh LRU and NOT be evicted when 3 new one-shot visitors arrive!
    expect(limiter.consume('visit-outcome-cookieless', '203.0.113.10', ENV).allowed).toBe(false);
    expect(limiter.consume('visit-outcome-cookieless', '198.51.100.3', ENV).allowed).toBe(true);
    expect(limiter.consume('visit-outcome-cookieless', '198.51.100.4', ENV).allowed).toBe(true);
    expect(limiter.consume('visit-outcome-cookieless', '198.51.100.5', ENV).allowed).toBe(true);

    // Even after 3 one-shot evictions in a maxBuckets=3 map, the throttled attacker bucket is preserved over count===1 buckets!
    const afterChurn = limiter.consume('visit-outcome-cookieless', '203.0.113.10', ENV);
    expect(afterChurn.allowed).toBe(false);
    if (!afterChurn.allowed) {
      expect(afterChurn.status).toBe(429);
    }
  });
});
