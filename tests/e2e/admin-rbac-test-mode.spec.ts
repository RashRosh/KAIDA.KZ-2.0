import { expect, test, type Browser, type Page } from '@playwright/test';
import { createDatabase } from '@/db/client';
import { bootstrapAdminOwner } from '@/modules/admin/application/admin-rbac.service';
import {
  ADMIN_ACTION_HEADER,
  ADMIN_ACTION_HEADER_VALUE,
  ADMIN_TEST_MODE_COOKIE_NAME,
} from '@/modules/admin/config/admin-rbac.config';
import { applyTestProductsSeed, rollbackTestProductsSeed } from '@/modules/test-mode/seed-test-products.service';
import { deterministicUuid } from '@/modules/test-mode/synthetic-food-dataset';
import { testDatabaseUrl } from '../integration/database';

const E2E_BATCH_ID = 'e2e-admin-rbac-food-v1';
const OWNER_PHONE = '+77000994801';
const SUPERUSER_PHONE = '+77000994802';
const ORDINARY_PHONE = '+77000994803';

const ALL_E2E_PHONES = [OWNER_PHONE, SUPERUSER_PHONE, ORDINARY_PHONE];

const EXPECTED_STEALTH_404_CONSOLE_ERROR =
  /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/;

function watchPageErrors(page: Page, options: { allowExpected404Resource?: boolean } = {}) {
  const errors: string[] = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (options.allowExpected404Resource && msg.type() === 'error' && EXPECTED_STEALTH_404_CONSOLE_ERROR.test(text)) {
      return;
    }
    if (msg.type() === 'error' || /hydrat|did not match|server rendered/i.test(text)) {
      errors.push(`console.${msg.type()}: ${text}`);
    }
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

async function signInPhone(page: Page, phone: string): Promise<{ id: string; phone: string }> {
  let reqRes = await page.request.post('/api/auth/otp/request', { data: { phone } });
  if (reqRes.status() === 429) {
    const { pool } = createDatabase(testDatabaseUrl(), { max: 1 });
    try {
      await pool.query(
        "UPDATE auth_otp_challenges SET created_at = created_at - interval '20 minutes' WHERE phone_e164 = $1",
        [phone],
      );
    } finally {
      await pool.end();
    }
    reqRes = await page.request.post('/api/auth/otp/request', { data: { phone } });
  }
  expect(reqRes.status()).toBe(201);
  const issued = (await reqRes.json()) as { challenge: { id: string }; delivery: { code: string } };
  const verRes = await page.request.post('/api/auth/otp/verify', {
    data: { challengeId: issued.challenge.id, code: issued.delivery.code },
  });
  expect(verRes.status()).toBe(200);
  const verified = (await verRes.json()) as { user: { id: string; phone: string } };
  return verified.user;
}

async function cleanupE2eData() {
  const { db, pool } = createDatabase(testDatabaseUrl(), { max: 2 });
  try {
    await rollbackTestProductsSeed({ batchId: E2E_BATCH_ID, database: db }).catch(() => undefined);
    const userRows = await pool.query<{ id: string }>('SELECT id FROM users WHERE phone_e164 = ANY($1::text[])', [ALL_E2E_PHONES]);
    const userIds = userRows.rows.map((r) => r.id);
    if (userIds.length > 0) {
      await pool.query('DELETE FROM admin_role_audit_log WHERE actor_user_id = ANY($1::uuid[]) OR target_user_id = ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM admin_roles WHERE user_id = ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM operator_feed_marks WHERE user_id = ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [userIds]);
    }
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164 = ANY($1::text[])', [ALL_E2E_PHONES]);
    if (userIds.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
  } finally {
    await pool.end();
  }
}

async function newUserPage(browser: Browser, baseURL: string, viewport = { width: 1366, height: 900 }) {
  const context = await browser.newContext({ baseURL, viewport });
  const page = await context.newPage();
  return { context, page };
}

test.describe('Admin RBAC (/operator) & Isolated TEST MODE', () => {
  test.describe.configure({ mode: 'serial' });

  test('enforces OWNER vs SUPERUSER vs ordinary user RBAC, step-up, CSRF, immediate revocation, TEST MODE isolation & RU/KK responsive UI', async ({
    browser,
    baseURL,
  }, info) => {
    // Single-OWNER DB partial unique index requires running this explicit 1366px + 360px sweep once without racing mobile/desktop workers.
    test.skip(info.project.name !== 'desktop', 'Covers both 1366px desktop and 360px mobile viewports in one serial RBAC flow.');

    await cleanupE2eData();
    {
      const { db, pool } = createDatabase(testDatabaseUrl(), { max: 2 });
      try {
        await applyTestProductsSeed({ batchId: E2E_BATCH_ID, database: db });
      } finally {
        await pool.end();
      }
    }

    const origin = baseURL ?? 'http://127.0.0.1:3100';
    const milkOfferId = deterministicUuid(E2E_BATCH_ID, 'offer:offer-01-milk');
    const milkPhotoId = deterministicUuid(E2E_BATCH_ID, 'photo:offer-01-milk:0');
    const dairySellerId = deterministicUuid(E2E_BATCH_ID, 'seller:seller-dairy-single');
    const dairyLocationId = deterministicUuid(E2E_BATCH_ID, 'location:loc-dairy-shop');

    try {
      // 1. Anonymous & ordinary user fail-closed checks (404 on /operator*, forged test-mode cookie ignored, 0 leakage)
    const ordinary = await newUserPage(browser, origin);
    try {
      const ordErrors = watchPageErrors(ordinary.page, { allowExpected404Resource: true });
      await signInPhone(ordinary.page, ORDINARY_PHONE);

      // Stealth 404 on operator routes & APIs
      expect((await ordinary.page.goto('/operator'))?.status()).toBe(404);
      expect((await ordinary.page.goto('/operator/access'))?.status()).toBe(404);
      expect((await ordinary.page.request.get('/api/operator/me')).status()).toBe(404);
      expect((await ordinary.page.request.get('/api/operator/roles')).status()).toBe(404);
      expect(
        (await ordinary.page.request.post('/api/operator/test-mode', {
          headers: { [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE },
          data: { enabled: true },
        })).status(),
      ).toBe(404);

      // Forge astap_admin_test_mode=1 cookie as ordinary user -> MUST NOT leak test products, photos, or banner
      await ordinary.context.addCookies([
        { name: ADMIN_TEST_MODE_COOKIE_NAME, value: '1', url: origin },
      ]);

      const ordSearch = await ordinary.page.request.get('/api/search?q=%D1%82%D0%B5%D1%81%D1%82');
      expect(ordSearch.status()).toBe(200);
      const ordSearchJson = (await ordSearch.json()) as { offers: { id: string }[] };
      expect(ordSearchJson.offers.some((o) => o.id === milkOfferId)).toBe(false);

      const ordRoute = await ordinary.page.request.get(`/api/offers/${milkOfferId}/route`, { maxRedirects: 0 });
      expect(ordRoute.status()).toBe(404);

      const ordPhoto = await ordinary.page.request.get(`/media/photos/${milkPhotoId}/display`);
      expect(ordPhoto.status()).toBe(404);

      await ordinary.page.goto('/');
      await expect(ordinary.page.getByTestId('test-mode-banner')).toHaveCount(0);

      await ordinary.page.goto(`/offers/${milkOfferId}`);
      await expect(ordinary.page.getByText('Молоко фермерское цельное 3.2% тест')).toHaveCount(0);

      await ordinary.page.goto(`/points/${dairyLocationId}`);
      await expect(ordinary.page.getByText('Молоко фермерское цельное 3.2% тест')).toHaveCount(0);

      await ordinary.page.goto(`/sellers/${dairySellerId}`);
      await expect(ordinary.page.getByText('Тестовый стенд · Молочная лавка')).toHaveCount(0);

      expect(ordErrors).toEqual([]);
    } finally {
      await ordinary.context.close();
    }

    // 2. Pre-verify SUPERUSER account via OTP so OWNER can grant role to an existing verified user
    const superCtx = await newUserPage(browser, origin, { width: 360, height: 800 });
    let superUserId = '';
    try {
      const superUser = await signInPhone(superCtx.page, SUPERUSER_PHONE);
      superUserId = superUser.id;
    } catch (err) {
      await superCtx.context.close();
      throw err;
    }

    // 3. OWNER login, bootstrap, CSRF, step-up expiration, RU/KK responsive UI (1366px & 360px), and grant SUPERUSER
    const ownerCtx = await newUserPage(browser, origin, { width: 1366, height: 900 });
    try {
      const ownerErrors = watchPageErrors(ownerCtx.page);
      const ownerUser = await signInPhone(ownerCtx.page, OWNER_PHONE);
      const { db, pool } = createDatabase(testDatabaseUrl(), { max: 2 });
      try {
        await bootstrapAdminOwner(OWNER_PHONE, { database: db });
      } finally {
        await pool.end();
      }

      // Missing CSRF header -> 403
      const noCsrfRes = await ownerCtx.page.request.post('/api/operator/roles/grant', {
        data: { phone: SUPERUSER_PHONE },
      });
      expect(noCsrfRes.status()).toBe(403);

      // Simulate expired step-up (>10 min) -> 403 STEP_UP_REQUIRED
      {
        const { pool: p } = createDatabase(testDatabaseUrl(), { max: 1 });
        try {
          await p.query(
            "UPDATE auth_sessions SET created_at = now() - interval '20 minutes', step_up_verified_at = now() - interval '20 minutes' WHERE user_id = $1",
            [ownerUser.id],
          );
        } finally {
          await p.end();
        }
      }
      const staleRes = await ownerCtx.page.request.post('/api/operator/roles/grant', {
        headers: { [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE },
        data: { phone: SUPERUSER_PHONE },
      });
      expect(staleRes.status()).toBe(403);
      const staleBody = (await staleRes.json()) as { error: { code: string } };
      expect(staleBody.error.code).toBe('STEP_UP_REQUIRED');

      // Refresh step-up via OTP login
      await signInPhone(ownerCtx.page, OWNER_PHONE);

      // Open /operator/access on desktop (1366px), test RU/KK switch, grant SUPERUSER
      await ownerCtx.page.goto('/operator/access');
      await expect(ownerCtx.page.getByTestId('access-current-role-badge')).toContainText('OWNER');
      await expect(ownerCtx.page.getByTestId('access-stepup-fresh')).toBeVisible();

      // Switch to KK and verify Kazakh labels render cleanly without overflow
      await ownerCtx.page.getByTestId('access-lang-kk').click();
      await expect(ownerCtx.page.getByRole('heading', { level: 1 })).toContainText('Қолжетімділік және тест режимі');
      await ownerCtx.page.getByTestId('access-lang-ru').click();
      await expect(ownerCtx.page.getByRole('heading', { level: 1 })).toContainText('Доступ и тестовый режим');

      // Grant SUPERUSER via UI
      await ownerCtx.page.getByTestId('grant-superuser-phone').fill(SUPERUSER_PHONE);
      await ownerCtx.page.getByTestId('grant-superuser-reason').fill('E2E moderator');
      await ownerCtx.page.getByTestId('grant-superuser-submit').click();
      await expect(ownerCtx.page.getByTestId(`role-row-${superUserId}`)).toBeVisible();
      await expect(ownerCtx.page.getByTestId(`role-row-${superUserId}`)).toContainText('+7 *** ***-48-02');
      // Full unmasked phone must never be displayed in DOM
      await expect(ownerCtx.page.locator('body')).not.toContainText(SUPERUSER_PHONE);

      // Check mobile 360px layout has zero horizontal overflow
      await ownerCtx.page.setViewportSize({ width: 360, height: 800 });
      const overflowPx = await ownerCtx.page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflowPx).toBeLessThanOrEqual(1);

      expect(ownerErrors).toEqual([]);

      // 4. SUPERUSER: read-only access page, 403 on privilege mutations, TEST MODE on/off, cache & photo isolation
      const superErrors = watchPageErrors(superCtx.page, { allowExpected404Resource: true });
      await superCtx.page.goto('/operator/access');
      await expect(superCtx.page.getByTestId('access-current-role-badge')).toContainText('SUPERUSER');
      await expect(superCtx.page.getByTestId('access-superuser-readonly-note')).toBeVisible();
      await expect(superCtx.page.getByTestId('access-grant-section')).toHaveCount(0);

      // Direct API privilege escalation attempts by SUPERUSER -> 403 FORBIDDEN
      expect((await superCtx.page.request.get('/api/operator/roles')).status()).toBe(403);
      expect(
        (await superCtx.page.request.post('/api/operator/roles/grant', {
          headers: { [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE },
          data: { phone: ORDINARY_PHONE },
        })).status(),
      ).toBe(403);
      expect(
        (await superCtx.page.request.post('/api/operator/roles/revoke', {
          headers: { [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE },
          data: { userId: ownerUser.id },
        })).status(),
      ).toBe(403);

      // With TEST MODE OFF: test photo returns 404 even to active SUPERUSER!
      expect((await superCtx.page.request.get(`/media/photos/${milkPhotoId}/display`)).status()).toBe(404);

      // Enable TEST MODE via UI button
      await superCtx.page.getByTestId('access-test-mode-toggle').click();
      await expect(superCtx.page.getByTestId('test-mode-banner')).toBeVisible();

      // Verify /api/search returns test offers with Cache-Control: private, no-store & Vary: Cookie
      const testSearchRes = await superCtx.page.request.get('/api/search?q=%D1%82%D0%B5%D1%81%D1%82');
      expect(testSearchRes.status()).toBe(200);
      expect(testSearchRes.headers()['cache-control']).toBe('private, no-store');
      expect(testSearchRes.headers()['vary']).toContain('Cookie');
      const testSearchJson = (await testSearchRes.json()) as { offers: { id: string }[] };
      expect(testSearchJson.offers.some((o) => o.id === milkOfferId)).toBe(true);

      // Verify test photo returns 200 with Cache-Control: private, no-store
      const testPhotoRes = await superCtx.page.request.get(`/media/photos/${milkPhotoId}/display`);
      expect(testPhotoRes.status()).toBe(200);
      expect(testPhotoRes.headers()['cache-control']).toBe('private, no-store');

      // Direct buyer pages render test product & banner
      await superCtx.page.goto(`/offers/${milkOfferId}`);
      await expect(superCtx.page.getByTestId('test-mode-banner')).toBeVisible();
      await expect(superCtx.page.getByText('Молоко фермерское цельное 3.2% тест')).toBeVisible();

      // Populate client sessionStorage caches, then click one-click Exit on banner
      await superCtx.page.evaluate(() => {
        window.sessionStorage.setItem('kaida:last-search', JSON.stringify({ v: 2, query: 'молоко тест', sort: 'relevance' }));
        window.sessionStorage.setItem('kaida:nearby-session-cache', JSON.stringify({ v: 1, savedAt: Date.now(), locale: 'ru', result: { offers: [] }, scrollTop: 0 }));
      });

      await superCtx.page.getByTestId('test-mode-exit-button').click();
      await expect(superCtx.page.getByTestId('test-mode-banner')).toHaveCount(0);

      // Client sessionStorage caches MUST be cleared immediately on exit
      const cachesAfterExit = await superCtx.page.evaluate(() => ({
        lastSearch: window.sessionStorage.getItem('kaida:last-search'),
        nearby: window.sessionStorage.getItem('kaida:nearby-session-cache'),
      }));
      expect(cachesAfterExit.lastSearch).toBeNull();
      expect(cachesAfterExit.nearby).toBeNull();

      // Test photo is 404 again after exiting TEST MODE
      expect((await superCtx.page.request.get(`/media/photos/${milkPhotoId}/display`)).status()).toBe(404);

      // Re-enable TEST MODE before revocation to verify immediate revocation disables BOTH /operator and TEST MODE
      const reEnableRes = await superCtx.page.request.post('/api/operator/test-mode', {
        headers: { [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE },
        data: { enabled: true },
      });
      expect(reEnableRes.status()).toBe(200);

      // 5. OWNER revokes SUPERUSER -> immediate denial on next request
      await ownerCtx.page.setViewportSize({ width: 1366, height: 900 });
      await ownerCtx.page.reload();
      await ownerCtx.page.getByTestId(`revoke-superuser-${superUserId}`).click();
      await expect(ownerCtx.page.getByTestId(`revoke-superuser-${superUserId}`)).toHaveCount(0);

      // SUPERUSER is immediately locked out (404 on /operator* & 0 test items despite astap_admin_test_mode=1 cookie)
      expect((await superCtx.page.request.get('/api/operator/me')).status()).toBe(404);
      expect((await superCtx.page.goto('/operator'))?.status()).toBe(404);
      const afterRevokeSearch = await superCtx.page.request.get('/api/search?q=%D1%82%D0%B5%D1%81%D1%82');
      const afterRevokeJson = (await afterRevokeSearch.json()) as { offers: { id: string }[] };
      expect(afterRevokeJson.offers.some((o) => o.id === milkOfferId)).toBe(false);
      expect((await superCtx.page.request.get(`/media/photos/${milkPhotoId}/display`)).status()).toBe(404);

      expect(superErrors).toEqual([]);
    } finally {
      await ownerCtx.context.close();
      await superCtx.context.close();
    }
    } finally {
      await cleanupE2eData();
    }
  });
});
