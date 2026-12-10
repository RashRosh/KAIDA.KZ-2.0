import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'S-QUICK-PRICE-TOGGLE is a mobile RU acceptance.');
  await page.setViewportSize({ width: 360, height: 800 });
});

async function signIn(request: APIRequestContext, phone: string) {
  const issued = await request.post('/api/auth/otp/request', { data: { phone } });
  expect(issued.status()).toBe(201);
  const { challenge, delivery } = await issued.json() as { challenge: { id: string }; delivery: { code: string } };
  const verified = await request.post('/api/auth/otp/verify', { data: { challengeId: challenge.id, code: delivery.code } });
  expect(verified.ok()).toBe(true);
}

async function cleanup(pool: Pool, phones: string[]) {
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (
    SELECT cs.id FROM seller_change_sets cs JOIN sellers s ON s.id=cs.seller_id
    JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM sellers WHERE owner_user_id IN (
    SELECT id FROM users WHERE phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164=ANY($1::text[]))', [phones]);
  await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=ANY($1::text[])', [phones]);
  await pool.query('DELETE FROM users WHERE phone_e164=ANY($1::text[])', [phones]);
}

async function withSeller(page: Page, phone: string, run: (pool: Pool, sellerId: string, pointId: string) => Promise<void>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const phones = [phone];
  try {
    await cleanup(pool, phones);
    await signIn(page.request, phone);
    const seller = await pool.query<{ id: string }>(
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'Быстрая витрина' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    const sellerId = seller.rows[0]!.id;
    const point = await pool.query<{ id: string }>(
      "INSERT INTO locations (seller_id, name, address_text, type, latitude, longitude) VALUES ($1, 'Главная точка', 'Алматы', 'shop', 43.25, 76.95) RETURNING id",
      [sellerId],
    );
    await run(pool, sellerId, point.rows[0]!.id);
  } finally {
    await cleanup(pool, phones).catch(() => undefined);
    await pool.end();
  }
}

async function addOffer(pool: Pool, sellerId: string, pointId: string, title: string, price = '1800') {
  const offer = await pool.query<{ id: string; card_id: string }>(
    `INSERT INTO offers (seller_id, location_id, title, title_search, card_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
     VALUES ($1, $2, $3, lower($3), gen_random_uuid(), $4, 'KZT', 'kg', 'active', now()) RETURNING id, card_id`,
    [sellerId, pointId, title, price],
  );
  return offer.rows[0]!;
}

async function buyerFinds(page: Page, title: string) {
  await page.goto('/');
  await page.getByLabel('Какой товар ищете?').fill(title);
  const responsePromise = page.waitForResponse((response) => response.url().includes('/api/search?') && response.request().method() === 'GET');
  await page.getByLabel('Какой товар ищете?').press('Enter');
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  return (await response.json()) as { offers: Array<{ title?: string; product?: { name: string } }> };
}

function assertNoOverflow(page: Page) {
  return page.evaluate(() => ({
    documentFits: document.documentElement.scrollWidth <= window.innerWidth + 1,
    dialogFits: (() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return true;
      const rect = dialog.getBoundingClientRect();
      return rect.left >= -1 && rect.right <= window.innerWidth + 1;
    })(),
  }));
}

test('quick price from seller showcase updates price and buyer search', async ({ page, browser, baseURL }) => {
  const sellerPhone = '+77000996001';
  await withSeller(page, sellerPhone, async (pool, sellerId, pointId) => {
    await addOffer(pool, sellerId, pointId, 'Абрикосы быстрые');
    await page.goto('/seller');
    await page.getByTestId(/^quick-price-open$/).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('quick-price-input').fill('2000');
    await expect(dialog.getByTestId('quick-price-confirm')).toContainText('Подтвердить: 1 800 → 2 000 ₸');
    await dialog.getByTestId('quick-price-confirm').click();
    await expect(page.getByRole('status').filter({ hasText: 'Цена обновлена' })).toBeVisible();
    await expect(page.getByText(/2\s?000 ₸/).first()).toBeVisible();

    const buyer = await browser.newContext({ baseURL, viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
    try {
      await signIn(buyer.request, '+77000996011');
      const buyerPage = await buyer.newPage();
      const found = await buyerFinds(buyerPage, 'Абрикосы');
      expect(found.offers.length).toBeGreaterThan(0);
      await expect(buyerPage.getByText(/2\s?000 ₸/).first()).toBeVisible();
    } finally {
      await buyer.close();
    }
  });
});

test('one-tap deactivation hides immediately and undo restores in 8 seconds', async ({ page, browser, baseURL }) => {
  const sellerPhone = '+77000996002';
  await withSeller(page, sellerPhone, async (pool, sellerId, pointId) => {
    await addOffer(pool, sellerId, pointId, 'Слива быстрая');
    await page.goto('/seller');
    await page.getByTestId('quick-deactivate').first().click();
    const toast = page.getByRole('status').filter({ hasText: 'снят с витрины' });
    await expect(toast).toBeVisible();
    await expect(toast.getByRole('button', { name: 'Отменить' })).toBeVisible();

    const buyer = await browser.newContext({ baseURL, viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
    try {
      await signIn(buyer.request, '+77000996012');
      const buyerPage = await buyer.newPage();
      expect((await buyerFinds(buyerPage, 'Слива')).offers.length).toBe(0);
    } finally {
      await buyer.close();
    }

    await toast.getByRole('button', { name: 'Отменить' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'снова на витрине' })).toBeVisible();
  });
});

test('reactivating a disabled card opens explicit change-set confirmation with price', async ({ page }) => {
  const sellerPhone = '+77000996003';
  await withSeller(page, sellerPhone, async (pool, sellerId, pointId) => {
    await addOffer(pool, sellerId, pointId, 'Груша быстрая');
    await page.goto('/seller');
    await page.getByTestId('quick-deactivate').first().click();
    await expect(page.getByRole('status').filter({ hasText: 'снят с витрины' })).toBeVisible();
    await page.goto('/seller');
    await page.getByRole('article').first().getByRole('button').first().click();
    await page.getByRole('button', { name: 'Включить' }).click();
    await expect(page).toHaveURL(/\/seller\/change-sets\/[^/]+/);
    await expect(page.getByText(/1\s?800 ₸/).first()).toBeVisible();
  });
});

test('revision conflict is visible and quick price sheet has no overflow at 360 and 320 with 200% text', async ({ page }) => {
  const sellerPhone = '+77000996004';
  await withSeller(page, sellerPhone, async (pool, sellerId, pointId) => {
    await addOffer(pool, sellerId, pointId, 'Кешью быстро');
    await page.route('**/api/seller/offers/*/price-change-sets', (route) =>
      route.fulfill({ status: 409, json: { error: { code: 'OFFER_CHANGED' } } }),
    );
    await page.goto('/seller');
    await page.getByTestId(/^quick-price-open$/).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByTestId('quick-price-input').fill('2000');
    await dialog.getByTestId('quick-price-confirm').click();
    await expect(dialog.getByText(/Карточка изменилась на другом устройстве/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Обновить данные' })).toBeVisible();

    await page.setViewportSize({ width: 360, height: 800 });
    expect(await assertNoOverflow(page)).toEqual({ documentFits: true, dialogFits: true });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    expect(await assertNoOverflow(page)).toEqual({ documentFits: true, dialogFits: true });
  });
});
