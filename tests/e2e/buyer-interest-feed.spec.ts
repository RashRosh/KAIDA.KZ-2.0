import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDatabase } from '../../src/db/client';
import { seedIds } from '../../src/db/seed';
import { testDatabaseUrl } from '../integration/database';

function watchBrowserErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/status of 401|status of 503/.test(msg.text())) {
      errors.push(`console.error: ${msg.text()}`);
    }
    if (/hydrat|did not match|server rendered/i.test(msg.text())) {
      errors.push(`hydration: ${msg.text()}`);
    }
  });
  return errors;
}

async function assertNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
}

async function mockGeolocation(page: Page, mode: 'allow' | 'deny') {
  await page.addInitScript((behavior) => {
    Object.defineProperty(window, '__forYouGeoCalls', { value: 0, writable: true, configurable: true });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition(success: PositionCallback, error?: PositionErrorCallback) {
          (window as unknown as { __forYouGeoCalls: number }).__forYouGeoCalls += 1;
          if (behavior === 'deny') {
            error?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
            return;
          }
          success({
            coords: {
              latitude: 43.238949,
              longitude: 76.889709,
              accuracy: 10,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
              toJSON: () => ({}),
            },
            timestamp: Date.now(),
            toJSON: () => ({}),
          } as GeolocationPosition);
        },
      },
    });
  }, mode);
}

const geoCalls = (page: Page) => page.evaluate(() => (window as unknown as { __forYouGeoCalls: number }).__forYouGeoCalls ?? 0);

test('guest /for-you and / stay private without auto-geo or Search Home clutter', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Buyer feed E2E runs on mobile project.');
  await page.setViewportSize({ width: 360, height: 780 });
  const errors = watchBrowserErrors(page);
  await mockGeolocation(page, 'allow');

  let homeInterestRequests = 0;
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/interests') homeInterestRequests += 1;
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Что ищете?' })).toBeVisible();
  await expect(page.getByTestId('home-for-you-link')).toHaveCount(0);
  expect(homeInterestRequests).toBe(0);

  await page.goto('/for-you');
  await expect(page.getByRole('heading', { level: 1, name: 'Для вас' })).toBeVisible();
  await expect(page.getByTestId('for-you-guest')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Найти товар', exact: true })).toHaveAttribute('href', '/');
  // 4-tab bottom navigation preserved
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  await expect(nav.getByRole('link')).toHaveText(['Поиск', 'Рядом', 'Сохранённое', 'Профиль']);
  await expect(nav.getByRole('link', { name: 'Сохранённое', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(await geoCalls(page)).toBe(0);
  await assertNoOverflow(page);
  expect(errors).toEqual([]);
});

test('full buyer /for-you flow: OTP -> 0 interests -> entries from / and /favourites -> chips, filter, opt-in geo, return from B08, inline unfollow, 503 retry, RU/KK, 320px+200% and desktop', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Full stateful flow runs once on mobile project with explicit viewport checks.');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 360, height: 780 });
  const errors = watchBrowserErrors(page);
  await mockGeolocation(page, 'allow');

  const phone = '+77000281401';
  const emptyProductId = randomUUID();
  const { pool } = createDatabase(testDatabaseUrl());
  const cleanup = async () => {
    await pool.query('DELETE FROM buyer_offer_favourites WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1)', [phone]);
    await pool.query('DELETE FROM buyer_interests WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1) OR product_id=$2', [phone, emptyProductId]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1)', [phone]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM product_localized_names WHERE product_id=$1', [emptyProductId]);
    await pool.query('DELETE FROM products WHERE id=$1', [emptyProductId]);
  };

  try {
    await cleanup();
    await pool.query('INSERT INTO products (id, name) VALUES ($1,$2)', [emptyProductId, 'Редкий шафран S14']);
    await pool.query("INSERT INTO product_localized_names (product_id, locale, name) VALUES ($1,'kk',$2)", [emptyProductId, 'Сирек шафран S14']);

    // 1. Guest opens /for-you and signs in via OTP -> 0-interest calm empty state
    await page.goto('/for-you');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await page.getByLabel('Телефон', { exact: true }).fill(phone);
    const otpReq = page.waitForResponse((r) => r.url().endsWith('/api/auth/otp/request'));
    await page.getByRole('button', { name: 'Получить код', exact: true }).click();
    const issued = await (await otpReq).json();
    await page.getByLabel('Код из 6 цифр', { exact: true }).fill(issued.delivery.code);
    await page.getByRole('dialog').getByRole('button', { name: 'Войти', exact: true }).click();

    await expect(page.getByTestId('for-you-empty-interests')).toBeVisible();
    await expect(page.getByText('В подборке пока нет товаров')).toBeVisible();

    // Signed-in buyer with 0 interests does NOT see home-for-you-link on /
    await page.goto('/');
    await expect(page.getByTestId('home-for-you-link')).toHaveCount(0);

    // 2. Add two explicit interests: seeded lambProduct (has active offers) + emptyProductId (0 active offers)
    expect((await page.request.put(`/api/interests/${seedIds.lambProduct}`)).status()).toBe(200);
    expect((await page.request.put(`/api/interests/${emptyProductId}`)).status()).toBe(200);

    // Conditional compact link on / now appears and navigates to /for-you
    await page.goto('/');
    const homeLink = page.getByTestId('home-for-you-link');
    await expect(homeLink).toBeVisible();
    await expect(homeLink).toContainText('Для вас · 2');
    await homeLink.click();
    await expect(page).toHaveURL(/\/for-you$/);
    await expect(page.getByTestId('for-you-offers-list')).toBeVisible();
    await expect(page.getByTestId('for-you-reason')).toBeVisible();

    // Entry from /favourites also navigates to /for-you
    await page.goto('/favourites');
    const favLink = page.getByTestId('favourites-for-you-link');
    await expect(favLink).toBeVisible();
    await favLink.click();
    await expect(page).toHaveURL(/\/for-you$/);
    await expect(page.getByTestId('for-you-offers-list').getByRole('article').first()).toBeVisible();
    expect(await geoCalls(page)).toBe(0);

    // 3. Chip filter: select product with 0 active offers -> local empty state + "Показать все"
    await page.getByTestId(`for-you-chip-${emptyProductId}`).getByRole('button').first().click();
    await expect(page.getByTestId('for-you-no-offers-product')).toBeVisible();
    await page.getByRole('button', { name: 'Показать все', exact: true }).click();
    await expect(page.getByTestId('for-you-offers-list').getByRole('article').first()).toBeVisible();

    // 4. Open B08 offer and return back to /for-you
    await page.getByTestId('for-you-offers-list').getByRole('article').first().getByRole('link').first().click();
    await expect(page).toHaveURL(/\/offers\/.+\?return=%2Ffor-you/);
    await page.getByRole('link', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(/\/for-you$/);
    await expect(page.getByTestId('for-you-offers-list')).toBeVisible();

    // 5. Explicit opt-in geo sorting (POST transient geo) + reset back to actuality
    const geoPost = page.waitForRequest((r) => r.url().includes('/api/discovery/for-you') && r.method() === 'POST');
    await page.getByTestId('for-you-geo-button').click();
    await geoPost;
    expect(await geoCalls(page)).toBe(1);
    await expect(page.getByTestId('for-you-geo-active')).toBeVisible();
    await page.getByTestId('for-you-reset-geo-button').click();
    await expect(page.getByTestId('for-you-geo-button')).toBeVisible();

    // 6. Responsive checks: 360px, 320px + 200%, and desktop 1280px (0 horizontal overflow)
    await assertNoOverflow(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await assertNoOverflow(page);
    await page.setViewportSize({ width: 320, height: 780 });
    await page.addStyleTag({ content: 'html{font-size:32px!important}' });
    await assertNoOverflow(page);

    // Reset viewport & font-size for KK check and unfollow
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/more');
    await page.getByRole('group', { name: 'Язык', exact: true }).getByRole('button', { name: 'Қазақша', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kk');

    await page.goto('/for-you');
    await expect(page.getByRole('heading', { level: 1, name: 'Сіз үшін' })).toBeVisible();
    await expect(page.getByTestId(`for-you-chip-${emptyProductId}`)).toContainText('Сирек шафран S14');
    await assertNoOverflow(page);

    // Switch back to RU
    await page.goto('/more');
    await page.getByRole('group', { name: 'Тіл', exact: true }).getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

    // 7. Inline unfollow removes chip and updates feed; removing both returns to 0-interest state
    await page.goto('/for-you');
    await expect(page.getByTestId(`for-you-chip-${emptyProductId}`)).toBeVisible();
    await page.getByTestId(`for-you-unfollow-${emptyProductId}`).click();
    await expect(page.getByTestId(`for-you-chip-${emptyProductId}`)).toHaveCount(0);
    await page.getByTestId(`for-you-unfollow-${seedIds.lambProduct}`).click();
    await expect(page.getByTestId('for-you-empty-interests')).toBeVisible();

    // 8. 503 error recovery
    let failOnce = true;
    await page.route('**/api/discovery/for-you?*', (route) => {
      if (failOnce) {
        failOnce = false;
        return route.fulfill({ status: 503, json: { error: { code: 'FOR_YOU_UNAVAILABLE' } } });
      }
      return route.continue();
    });
    await page.reload();
    await expect(page.getByTestId('for-you-error')).toBeVisible();
    await page.getByRole('button', { name: 'Повторить', exact: true }).click();
    await expect(page.getByTestId('for-you-empty-interests')).toBeVisible();
    await page.unroute('**/api/discovery/for-you?*');

    // 9. Logout clears private view immediately
    await page.request.post('/api/auth/logout');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('kaida-session-change')));
    await expect(page.getByTestId('for-you-guest')).toBeVisible();

    expect(errors).toEqual([]);
  } finally {
    await cleanup();
    await pool.end();
  }
});

test('geolocation denial on /for-you shows calm notice and keeps actuality feed', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile geo denial check.');
  await page.setViewportSize({ width: 360, height: 780 });
  const errors = watchBrowserErrors(page);
  await mockGeolocation(page, 'deny');

  const phone = '+77000281402';
  const { pool } = createDatabase(testDatabaseUrl());
  const cleanup = async () => {
    await pool.query('DELETE FROM buyer_interests WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1)', [phone]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1)', [phone]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
  };

  try {
    await cleanup();
    const reqRes = await (await page.request.post('/api/auth/otp/request', { data: { phone } })).json();
    expect((await page.request.post('/api/auth/otp/verify', { data: { challengeId: reqRes.challenge.id, code: reqRes.delivery.code } })).ok()).toBe(true);
    expect((await page.request.put(`/api/interests/${seedIds.lambProduct}`)).status()).toBe(200);

    await page.goto('/for-you');
    await expect(page.getByTestId('for-you-offers-list')).toBeVisible();
    await page.getByTestId('for-you-geo-button').click();
    await expect(page.getByTestId('for-you-geo-denied')).toBeVisible();
    await expect(page.getByTestId('for-you-offers-list')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await cleanup();
    await pool.end();
  }
});
