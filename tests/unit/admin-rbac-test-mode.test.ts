import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NEARBY_SESSION_CACHE_KEY,
  readNearbySessionCache,
  writeNearbySessionCache,
} from '../../src/app/(buyer)/nearby/NearbyFeed';
import {
  getTestModeAuthStatus,
  getTestModeGeneration,
  invalidateTestModeSession,
  isTestModeAuthorized,
  markTestModeAuthorized,
  resetTestModeGuardForTests,
  revalidateTestModeAccess,
  subscribeTestModeInvalidation,
  type TestModeInvalidationReason,
} from '../../src/app/_components/test-mode-guard';
import { announceSessionChange, watchSessionChanges } from '../../src/app/_components/session-change';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import {
  effectiveSessionVerifiedAt,
  evaluateStepUpFreshness,
  hasAdminActionCsrfHeader,
} from '../../src/modules/admin/application/admin-rbac.service';
import {
  parseCookieFromHeader,
  resolveAdminTestModeFromRequest,
  resolveAdminTestModeFromTokens,
  testModeCacheHeaders,
} from '../../src/modules/admin/application/test-mode-session';
import {
  ADMIN_ACTION_HEADER,
  ADMIN_ACTION_HEADER_VALUE,
  ADMIN_TEST_MODE_COOKIE_NAME,
  buildTestModeCookie,
  DEFAULT_STEP_UP_MAX_AGE_SECONDS,
  isAdminRbacStrict,
  maskAdminPhone,
  readStepUpMaxAgeSeconds,
} from '../../src/modules/admin/config/admin-rbac.config';
import {
  grantSuperuserBodySchema,
  revokeSuperuserBodySchema,
  testModeBodySchema,
} from '../../src/modules/admin/contracts/admin-rbac.contract';
import { adminAuditActionLabel, adminMessages, adminRoleLabel } from '../../src/modules/admin/i18n/admin-i18n';
import { recordBuyerActionEvent } from '../../src/modules/buyer-action-events/application/record-buyer-action-event';
import { InvalidPhoneError, normalizeKzPhone } from '../../src/modules/identity/phone/normalize-phone';
import { recordSearchEvent } from '../../src/modules/search-events/application/record-search-event';
import { assertValidBatchId, dryRunTestProductsSeed } from '../../src/modules/test-mode/seed-test-products.service';
import {
  DEFAULT_TEST_SEED_BATCH_ID,
  deterministicUuid,
  EXACT_SYNTHETIC_CARD_COUNT,
  EXACT_SYNTHETIC_OFFER_COUNT,
  SYNTHETIC_FOOD_LOCATIONS,
  SYNTHETIC_FOOD_OFFERS,
  SYNTHETIC_FOOD_SELLERS,
  SYNTHETIC_OWNER_PHONE_E164,
  TEST_TITLE_SUFFIX_PATTERN,
  validateSyntheticFoodDataset,
} from '../../src/modules/test-mode/synthetic-food-dataset';

describe('Admin RBAC config, masking, step-up & CSRF guards', () => {
  it('masks Kazakhstan phones as +7 *** ***-XX-XX without leaking digits', () => {
    expect(maskAdminPhone('+77015551234')).toBe('+7 *** ***-12-34');
    expect(maskAdminPhone(null)).toBe('—');
    expect(maskAdminPhone(undefined)).toBe('—');
  });

  it('parses ADMIN_RBAC_STRICT and ADMIN_STEP_UP_MAX_AGE_SECONDS safely', () => {
    expect(isAdminRbacStrict({})).toBe(false);
    expect(isAdminRbacStrict({ ADMIN_RBAC_STRICT: '0' })).toBe(false);
    expect(isAdminRbacStrict({ ADMIN_RBAC_STRICT: '1' })).toBe(true);

    expect(readStepUpMaxAgeSeconds({})).toBe(DEFAULT_STEP_UP_MAX_AGE_SECONDS);
    expect(readStepUpMaxAgeSeconds({ ADMIN_STEP_UP_MAX_AGE_SECONDS: '300' })).toBe(300);
    expect(() => readStepUpMaxAgeSeconds({ ADMIN_STEP_UP_MAX_AGE_SECONDS: '5' })).toThrow();
    expect(() => readStepUpMaxAgeSeconds({ ADMIN_STEP_UP_MAX_AGE_SECONDS: 'abc' })).toThrow();
  });

  it('builds HttpOnly SameSite=Lax TEST MODE cookies for enable and disable', () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const enabled = buildTestModeCookie(true, true, now);
    expect(enabled.name).toBe(ADMIN_TEST_MODE_COOKIE_NAME);
    expect(enabled.value).toBe('1');
    expect(enabled.httpOnly).toBe(true);
    expect(enabled.sameSite).toBe('lax');
    expect(enabled.path).toBe('/');
    expect(enabled.secure).toBe(true);
    expect(enabled.maxAge).toBeGreaterThan(0);

    const disabled = buildTestModeCookie(false, false, now);
    expect(disabled.value).toBe('');
    expect(disabled.maxAge).toBe(0);
    expect(disabled.expires.getTime()).toBe(0);
  });

  it('computes step-up freshness as GREATEST(created_at, COALESCE(step_up_verified_at, created_at)) within max age', () => {
    const created = new Date('2026-12-01T10:00:00.000Z');
    const refreshed = new Date('2026-12-01T10:20:00.000Z');

    expect(effectiveSessionVerifiedAt(created, null).toISOString()).toBe(created.toISOString());
    expect(effectiveSessionVerifiedAt(created, refreshed).toISOString()).toBe(refreshed.toISOString());

    const fresh = evaluateStepUpFreshness(created, null, new Date('2026-12-01T10:10:00.000Z'), 600);
    expect(fresh.stepUpFresh).toBe(true);

    const stale = evaluateStepUpFreshness(created, null, new Date('2026-12-01T10:10:01.000Z'), 600);
    expect(stale.stepUpFresh).toBe(false);

    const refreshedFresh = evaluateStepUpFreshness(created, refreshed, new Date('2026-12-01T10:25:00.000Z'), 600);
    expect(refreshedFresh.stepUpFresh).toBe(true);
  });

  it('requires explicit X-ASTAP-Admin-Action: 1 header for admin mutations', () => {
    const valid = new Request('https://astap.kz/api/operator/roles/grant', {
      method: 'POST',
      headers: { [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE },
    });
    const missing = new Request('https://astap.kz/api/operator/roles/grant', { method: 'POST' });
    const wrong = new Request('https://astap.kz/api/operator/roles/grant', {
      method: 'POST',
      headers: { [ADMIN_ACTION_HEADER]: '0' },
    });

    expect(hasAdminActionCsrfHeader(valid)).toBe(true);
    expect(hasAdminActionCsrfHeader(missing)).toBe(false);
    expect(hasAdminActionCsrfHeader(wrong)).toBe(false);
  });

  it('fails closed on missing cookie or missing session without hitting DB, and emits private/no-store + Vary headers', async () => {
    expect(parseCookieFromHeader('foo=1; astap_admin_test_mode=1; bar=2', ADMIN_TEST_MODE_COOKIE_NAME)).toBe('1');
    expect(parseCookieFromHeader('foo=1', ADMIN_TEST_MODE_COOKIE_NAME)).toBeUndefined();

    expect(await resolveAdminTestModeFromTokens('some-token', undefined)).toEqual({ active: false, admin: null });
    expect(await resolveAdminTestModeFromTokens('some-token', '0')).toEqual({ active: false, admin: null });
    expect(await resolveAdminTestModeFromTokens(undefined, '1')).toEqual({ active: false, admin: null });

    expect(testModeCacheHeaders(true)).toEqual({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
    expect(testModeCacheHeaders(false)).toEqual({ 'Cache-Control': 'no-store' });
  });

  it('fails closed without throwing on malformed percent-encoded Cookie headers (B-1)', async () => {
    expect(parseCookieFromHeader('astap_admin_test_mode=%', ADMIN_TEST_MODE_COOKIE_NAME)).toBeUndefined();
    expect(parseCookieFromHeader('kaida_session=%ZZ; astap_admin_test_mode=1', 'kaida_session')).toBeUndefined();

    const malformedTestModeReq = new Request('https://example.invalid/api/search?q=test', {
      headers: { cookie: 'astap_admin_test_mode=%' },
    });
    expect(await resolveAdminTestModeFromRequest(malformedTestModeReq)).toEqual({ active: false, admin: null });

    const malformedSessionReq = new Request('https://example.invalid/api/offers/00000000-0000-4000-8000-000000000001/action-events', {
      headers: { cookie: 'kaida_session=%ZZ; astap_admin_test_mode=1' },
    });
    expect(await resolveAdminTestModeFromRequest(malformedSessionReq)).toEqual({ active: false, admin: null });
  });

  it('validates RBAC request schemas strictly', () => {
    expect(grantSuperuserBodySchema.safeParse({ phone: '+77015551234', reason: 'Shift mod' }).success).toBe(true);
    expect(grantSuperuserBodySchema.safeParse({ phone: '+77015551234', extra: true }).success).toBe(false);

    expect(revokeSuperuserBodySchema.safeParse({ userId: '00000000-0000-4000-8000-000000000001' }).success).toBe(true);
    expect(revokeSuperuserBodySchema.safeParse({ phone: '+77015551234' }).success).toBe(true);
    expect(revokeSuperuserBodySchema.safeParse({}).success).toBe(false);

    expect(testModeBodySchema.safeParse({ enabled: true }).success).toBe(true);
    expect(testModeBodySchema.safeParse({ enabled: '1' }).success).toBe(false);
  });
});

describe('Synthetic 20-product food dataset invariants', () => {
  it('passes full dataset validation with exact 20 distinct food product cards across 21 offer rows ending in " тест"', () => {
    const result = validateSyntheticFoodDataset();
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.stats.cards).toBe(EXACT_SYNTHETIC_CARD_COUNT);
    expect(result.stats.offers).toBe(EXACT_SYNTHETIC_OFFER_COUNT);
    expect(result.stats.sellers).toBe(4);
    expect(result.stats.locations).toBe(6);
    expect(result.stats.inactiveOffers).toBe(2);
    expect(result.stats.operatorRemovedOffers).toBe(1);
    expect(result.stats.wholesaleOnlyOffers).toBeGreaterThanOrEqual(2);
    expect(result.stats.retailAndWholesaleOffers).toBeGreaterThanOrEqual(2);
    expect(result.stats.privateHomeLocations).toBe(1);
    expect(result.stats.sharedCardGroups).toBeGreaterThanOrEqual(1);
    expect(result.stats.longTitlesCount).toBeGreaterThanOrEqual(2);
    expect(result.stats.categories.length).toBeGreaterThanOrEqual(10);

    const sharedApples = SYNTHETIC_FOOD_OFFERS.filter((o) => o.cardKey === 'card-04-apples-shared');
    expect(sharedApples).toHaveLength(2);
    expect(new Set(sharedApples.map((o) => o.locationKey)).size).toBe(2);
    expect(sharedApples.find((o) => o.key === 'offer-05-apples-south')?.priceOwn).toBe(true);

    for (const offer of SYNTHETIC_FOOD_OFFERS) {
      expect(TEST_TITLE_SUFFIX_PATTERN.test(offer.title), offer.title).toBe(true);
      expect(offer.title.length, offer.title).toBeLessThanOrEqual(80);
    }

    for (const seller of SYNTHETIC_FOOD_SELLERS) {
      expect(seller.displayName.startsWith('Тестовый стенд')).toBe(true);
    }

    const homePoints = SYNTHETIC_FOOD_LOCATIONS.filter((l) => l.type === 'home');
    expect(homePoints).toHaveLength(1);
    expect(homePoints[0]!.latitude).toBeNull();
    expect(homePoints[0]!.longitude).toBeNull();
  });

  it('uses reserved non-KZ synthetic owner phone rejected by normalizeKzPhone', () => {
    expect(SYNTHETIC_OWNER_PHONE_E164).toBe('+99900000001');
    expect(() => normalizeKzPhone(SYNTHETIC_OWNER_PHONE_E164)).toThrow(InvalidPhoneError);
  });

  it('generates deterministic UUIDs per batch and validates batch IDs strictly', () => {
    const a1 = deterministicUuid(DEFAULT_TEST_SEED_BATCH_ID, 'offer:offer-01-milk');
    const a2 = deterministicUuid(DEFAULT_TEST_SEED_BATCH_ID, 'offer:offer-01-milk');
    const b1 = deterministicUuid('other-batch-v2', 'offer:offer-01-milk');
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
    expect(a1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    expect(assertValidBatchId('astap-food-test-v1')).toBe('astap-food-test-v1');
    expect(() => assertValidBatchId('ab')).toThrow();
    expect(() => assertValidBatchId('UPPER_BAD')).toThrow();
    expect(() => assertValidBatchId('bad/slash')).toThrow();

    const dryRun = dryRunTestProductsSeed();
    expect(dryRun.valid).toBe(true);
    expect(dryRun.stats.cards).toBe(20);
    expect(dryRun.stats.offers).toBe(21);
  });
});

describe('NearbyFeed client cache TEST MODE isolation', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const store = new Map<string, string>();
    const sessionStorage = {
      get length() { return store.size; },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    };
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
    }
  });

  it('refuses to persist or restore TEST MODE responses while preserving normal Nearby session caching', () => {
    const now = 1_700_000_000_000;
    const sampleOffer = {
      id: '10000000-0000-4000-8000-000000000001',
      product: { id: '20000000-0000-4000-8000-000000000001', name: 'Молоко фермерское тест', nameLocale: 'ru' as const },
      seller: { id: '30000000-0000-4000-8000-000000000001', displayName: 'Тестовый стенд' },
      location: {
        id: '40000000-0000-4000-8000-000000000001',
        name: 'Точка 1',
        addressText: 'Тестовый адрес',
        openingHours: unsetOpeningHours(),
      },
      price: { amount: '580', currency: 'KZT' as const, unit: 'л' },
      sellerComment: null,
      actuality: { days: 0, ageing: false },
      lastConfirmedAt: '2026-12-15T09:45:00.000Z',
      routeAvailable: true,
      distanceMeters: 120,
    };

    // Normal non-test response IS persisted and restored cleanly.
    const normalResponse = { offers: [sampleOffer], distanceBasis: 'straight' as const };
    writeNearbySessionCache('ru', normalResponse, 180, now);
    expect(window.sessionStorage.getItem(NEARBY_SESSION_CACHE_KEY)).not.toBeNull();
    expect(readNearbySessionCache('ru', now + 10_000)?.result.offers).toHaveLength(1);
    expect(readNearbySessionCache('ru', now + 10_000)?.scrollTop).toBe(180);

    // TEST MODE response MUST NEVER be persisted and clears any prior cached entry.
    const testModeResponse = { offers: [sampleOffer], distanceBasis: 'straight' as const, testMode: true };
    writeNearbySessionCache('ru', testModeResponse, 0, now);
    expect(window.sessionStorage.getItem(NEARBY_SESSION_CACHE_KEY)).toBeNull();
    expect(readNearbySessionCache('ru', now + 10_000)).toBeNull();

    // Even if a pre-existing/injected sessionStorage payload contains testMode: true, readNearbySessionCache rejects & deletes it.
    window.sessionStorage.setItem(
      NEARBY_SESSION_CACHE_KEY,
      JSON.stringify({ v: 1, savedAt: now, locale: 'ru', result: testModeResponse, scrollTop: 0 }),
    );
    expect(readNearbySessionCache('ru', now + 10_000)).toBeNull();
    expect(window.sessionStorage.getItem(NEARBY_SESSION_CACHE_KEY)).toBeNull();
  });
});

describe('test-mode-guard generation, invalidation & fail-closed revalidation', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    resetTestModeGuardForTests();
    const store = new Map<string, string>();
    const sessionStorage = {
      get length() { return store.size; },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    };
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    resetTestModeGuardForTests();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
    }
  });

  it('bumps monotonic generation, clears all client test caches, and notifies subscribers synchronously on invalidation', () => {
    markTestModeAuthorized();
    expect(isTestModeAuthorized()).toBe(true);
    expect(getTestModeAuthStatus()).toBe('authorized');
    const startGen = getTestModeGeneration();

    window.sessionStorage.setItem(NEARBY_SESSION_CACHE_KEY, '{"v":1}');
    window.sessionStorage.setItem('kaida:last-search', '{"v":2}');
    window.sessionStorage.setItem('kaida:visit-signal:offer-1', '1');

    const events: Array<{ reason: TestModeInvalidationReason; gen: number }> = [];
    const offThrow = subscribeTestModeInvalidation(() => {
      throw new Error('subscriber failure must not block cleanup');
    });
    const offTrack = subscribeTestModeInvalidation((reason, gen) => {
      events.push({ reason, gen });
    });

    // Simulate in-flight request capturing generation before exit
    const inFlightAuthGen = getTestModeGeneration();
    const nextGen = invalidateTestModeSession('exit');

    expect(nextGen).toBe(startGen + 1);
    expect(inFlightAuthGen).not.toBe(getTestModeGeneration());
    expect(isTestModeAuthorized()).toBe(false);
    expect(getTestModeAuthStatus()).toBe('revoked');
    expect(events).toEqual([{ reason: 'exit', gen: nextGen }]);
    expect(window.sessionStorage.getItem(NEARBY_SESSION_CACHE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem('kaida:last-search')).toBeNull();
    expect(window.sessionStorage.getItem('kaida:visit-signal:offer-1')).toBeNull();

    offThrow();
    offTrack();
  });

  it('fails closed on 404, testModeActive=false, malformed JSON, and network errors during revalidateTestModeAccess', async () => {
    markTestModeAuthorized();
    const seenReasons: TestModeInvalidationReason[] = [];
    const off = subscribeTestModeInvalidation((reason) => {
      seenReasons.push(reason);
    });

    // 1. Server confirms active -> authorized, no invalidation
    const activeOutcome = await revalidateTestModeAccess({
      fetchImpl: async () => new Response(JSON.stringify({ testModeActive: true }), { status: 200 }),
    });
    expect(activeOutcome).toBe('active');
    expect(isTestModeAuthorized()).toBe(true);
    expect(seenReasons).toEqual([]);

    // 2. Server returns 404 (revoked / logged out) -> revoked + invalidated
    const genBefore404 = getTestModeGeneration();
    const revoked404 = await revalidateTestModeAccess({
      fetchImpl: async () => new Response(null, { status: 404 }),
    });
    expect(revoked404).toBe('revoked');
    expect(isTestModeAuthorized()).toBe(false);
    expect(getTestModeAuthStatus()).toBe('revoked');
    expect(getTestModeGeneration()).toBe(genBefore404 + 1);

    // 3. Server returns 200 with testModeActive: false -> revoked + invalidated
    markTestModeAuthorized();
    const revokedFalse = await revalidateTestModeAccess({
      fetchImpl: async () => new Response(JSON.stringify({ testModeActive: false }), { status: 200 }),
    });
    expect(revokedFalse).toBe('revoked');
    expect(isTestModeAuthorized()).toBe(false);
    expect(getTestModeAuthStatus()).toBe('revoked');

    // 4. Network error -> FAIL CLOSED (network_error, status='unknown', generation bumped, caches cleared)
    markTestModeAuthorized();
    window.sessionStorage.setItem(NEARBY_SESSION_CACHE_KEY, '{"v":1}');
    const genBeforeNetErr = getTestModeGeneration();
    const netOutcome = await revalidateTestModeAccess({
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(netOutcome).toBe('network_error');
    expect(isTestModeAuthorized()).toBe(false);
    expect(getTestModeAuthStatus()).toBe('unknown');
    expect(getTestModeGeneration()).toBe(genBeforeNetErr + 1);
    expect(window.sessionStorage.getItem(NEARBY_SESSION_CACHE_KEY)).toBeNull();

    // 5. Malformed JSON -> FAIL CLOSED (network_error)
    markTestModeAuthorized();
    const badJsonOutcome = await revalidateTestModeAccess({
      fetchImpl: async () => new Response('not-json', { status: 200 }),
    });
    expect(badJsonOutcome).toBe('network_error');
    expect(isTestModeAuthorized()).toBe(false);
    expect(getTestModeAuthStatus()).toBe('unknown');

    expect(seenReasons).toEqual(['revoked', 'revoked', 'revalidation_failed', 'revalidation_failed']);
    off();
  });

  it('invalidates test-mode generation ONCE per session-change event across multiple watchSessionChanges subscribers', () => {
    const target = new EventTarget();
    Object.defineProperty(globalThis, 'window', {
      value: {
        sessionStorage: window.sessionStorage,
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
      },
      configurable: true,
      writable: true,
    });

    const invalidationGens: number[] = [];
    const offGuard = subscribeTestModeInvalidation((_reason, gen) => {
      invalidationGens.push(gen);
    });

    // Simulate two mounted components (e.g. ForYouView + useFavourites) subscribing to session changes.
    // Subscriber 1 captures generation when starting a fresh revalidation fetch; subscriber 2 must NOT bump it again.
    let sub1CapturedGen = -1;
    let sub2SeenGen = -1;
    const off1 = watchSessionChanges(() => {
      sub1CapturedGen = getTestModeGeneration();
    });
    const off2 = watchSessionChanges(() => {
      sub2SeenGen = getTestModeGeneration();
    });

    try {
      // 1. Direct CustomEvent dispatch (as in logout/external dispatch)
      const genBeforeRaw = getTestModeGeneration();
      window.dispatchEvent(new CustomEvent('kaida-session-change'));
      expect(invalidationGens).toEqual([genBeforeRaw + 1]);
      expect(sub1CapturedGen).toBe(genBeforeRaw + 1);
      expect(sub2SeenGen).toBe(genBeforeRaw + 1);
      expect(getTestModeGeneration()).toBe(sub1CapturedGen);

      // 2. announceSessionChange() must also invalidate exactly ONCE (not once + N subscribers)
      const genBeforeAnnounce = getTestModeGeneration();
      announceSessionChange(true);
      expect(invalidationGens).toEqual([genBeforeRaw + 1, genBeforeAnnounce + 1]);
      expect(sub1CapturedGen).toBe(genBeforeAnnounce + 1);
      expect(sub2SeenGen).toBe(genBeforeAnnounce + 1);
      expect(getTestModeGeneration()).toBe(sub1CapturedGen);
    } finally {
      off1();
      off2();
      offGuard();
    }
  });
});

describe('Admin & TEST MODE RU/KK i18n parity and analytics isolation', () => {
  it('maintains 100% RU/KK key parity with non-empty values', () => {
    expect(Object.keys(adminMessages.kk).sort()).toEqual(Object.keys(adminMessages.ru).sort());
    for (const locale of ['ru', 'kk'] as const) {
      for (const [key, value] of Object.entries(adminMessages[locale])) {
        expect(value.trim(), `${locale}.${key}`).not.toBe('');
      }
      expect(adminRoleLabel(locale, 'owner').trim()).not.toBe('');
      expect(adminRoleLabel(locale, 'superuser').trim()).not.toBe('');
      for (const action of [
        'bootstrap_owner',
        'grant_superuser',
        'revoke_superuser',
        'denied_privilege_change',
        'test_mode_enable',
        'test_mode_disable',
      ] as const) {
        expect(adminAuditActionLabel(locale, action).trim()).not.toBe('');
      }
    }
  });

  it('skips search_events and buyer_action_events writes immediately when testModeActive is true', async () => {
    const searchStatus = await recordSearchEvent(
      { entry: 'submit', query: 'молоко тест', resolvedProductId: null, resolution: 'unresolved', resultCount: 1 },
      { testModeActive: true },
    );
    expect(searchStatus).toBe('ignored');

    const actionStatus = await recordBuyerActionEvent(
      '00000000-0000-4000-8000-000000000001',
      { action: 'route', surface: 'offer' },
      { testModeActive: true },
    );
    expect(actionStatus).toBe('skipped');
  });
});
