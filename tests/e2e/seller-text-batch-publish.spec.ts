import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'seller text batch publication is a mobile RU acceptance');
  await page.setViewportSize({ width: 360, height: 800 });
});

async function signIn(request: APIRequestContext, phone: string) {
  const issued = await request.post('/api/auth/otp/request', { data: { phone } });
  expect(issued.status()).toBe(201);
  const { challenge, delivery } = await issued.json() as { challenge: { id: string }; delivery: { code: string } };
  const verified = await request.post('/api/auth/otp/verify', {
    data: { challengeId: challenge.id, code: delivery.code },
  });
  expect(verified.ok()).toBe(true);
}

async function cleanup(pool: Pool, phones: string[]) {
  await pool.query(`DELETE FROM seller_text_submissions WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (
    SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id=i.change_set_id
    JOIN sellers s ON s.id=cs.seller_id JOIN users u ON u.id=s.owner_user_id
    WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (
    SELECT cs.id FROM seller_change_sets cs JOIN sellers s ON s.id=cs.seller_id
    JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM offer_drafts WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM offer_photos WHERE offer_id IN (
    SELECT o.id FROM offers o JOIN sellers s ON s.id=o.seller_id
    JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (
    SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM sellers WHERE owner_user_id IN (
    SELECT id FROM users WHERE phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query(`DELETE FROM auth_sessions WHERE user_id IN (
    SELECT id FROM users WHERE phone_e164=ANY($1::text[])
  )`, [phones]);
  await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=ANY($1::text[])', [phones]);
  await pool.query('DELETE FROM users WHERE phone_e164=ANY($1::text[])', [phones]);
}

async function withSeller<T>(page: Page, phone: string, extraPhones: string[], run: () => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const allPhones = [phone, ...extraPhones];
  try {
    await cleanup(pool, allPhones);
    await signIn(page.request, phone);
    const setup = await page.request.post('/api/seller/setup', {
      data: { seller: { displayName: 'Пакетный продавец' }, location: { name: 'Пакетная точка', type: 'shop', addressText: 'Алматы' } },
    });
    expect(setup.ok()).toBe(true);
    return await run();
  } finally {
    await cleanup(pool, allPhones).catch(() => undefined);
    await pool.end();
  }
}

async function openTextReview(page: Page, text: string) {
  await page.goto('/seller/text-input');
  await page.getByLabel('Список товаров').fill(text);
  await page.getByRole('button', { name: 'Разобрать в черновики' }).click();
  await expect(page).toHaveURL(/\/seller\/text-input\/review\?input=/);
  await expect(page.getByTestId('text-input-review')).toBeVisible();
}

async function buyerFinds(page: Page, title: string) {
  await page.goto('/');
  await page.getByLabel('Какой товар ищете?').fill(title);
  const responsePromise = page.waitForResponse((response) =>
    response.url().includes('/api/search?') && response.request().method() === 'GET',
  );
  await page.getByLabel('Какой товар ищете?').press('Enter');
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  return (await response.json()) as { offers: Array<{ title?: string; location: { name: string } }> };
}

async function offerCount(phone: string) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    return Number((await pool.query(`
      SELECT count(*) FROM offers o
      JOIN sellers s ON s.id=o.seller_id
      JOIN users u ON u.id=s.owner_user_id
      WHERE u.phone_e164=$1
    `, [phone])).rows[0].count);
  } finally {
    await pool.end();
  }
}

test('mixed review publishes selected ready drafts and leaves unchecked and incomplete drafts private', async ({ page, browser, baseURL }) => {
  const sellerPhone = '+77000996101';
  const buyerPhone = '+77000996111';
  await withSeller(page, sellerPhone, [buyerPhone], async () => {
    await openTextReview(page, [
      'Пакетный творог 1850 за кг',
      'Пакетная брынза 2400 за кг',
      'Пакетный кефир 620 за шт',
      'Пакетный сыр 950',
      'Пакетное масло 1400 за шт',
      'Пакетное масло 1600 за шт',
    ].join('\n'));

    const ready = page.locator('[data-testid^="text-batch-select-"]');
    // 3 clean ready drafts have checkboxes (incomplete unit + conflicting price do not).
    await expect(ready).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) await expect(ready.nth(i)).toBeChecked();
    await expect(page.getByTestId('text-price-unready')).toBeVisible();
    await expect(page.getByTestId('text-drafts-batch-publish')).toContainText('Проверить и опубликовать · 3');

    await ready.nth(0).uncheck();
    await expect(page.getByTestId('text-drafts-batch-publish')).toContainText('Проверить и опубликовать · 2');
    await page.getByTestId('text-drafts-batch-publish').click();

    await expect(page).toHaveURL(/\/seller\/change-sets\/[0-9a-f-]+/);
    await expect(page.getByText('Пакетная брынза')).toBeVisible();
    await expect(page.getByText('Пакетный кефир')).toBeVisible();
    await page.getByRole('button', { name: 'Подтвердить и опубликовать' }).click();
    await expect(page).toHaveURL(/\/seller\/text-input\/review\?input=/);
    await expect(page.getByTestId('text-review-published')).toContainText('Опубликовано');
    expect(await offerCount(sellerPhone)).toBe(2);

    // Remaining single ready draft shows N=1 batch publish button.
    await expect(ready).toHaveCount(1);
    await expect(page.getByTestId('text-drafts-batch-publish')).toContainText('Проверить и опубликовать · 1');

    const buyer = await browser.newContext({ baseURL, viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
    try {
      await signIn(buyer.request, buyerPhone);
      const buyerPage = await buyer.newPage();
      expect((await buyerFinds(buyerPage, 'Пакетная брынза')).offers.length).toBeGreaterThan(0);
      expect((await buyerFinds(buyerPage, 'Пакетный кефир')).offers.length).toBeGreaterThan(0);
      expect((await buyerFinds(buyerPage, 'Пакетный творог')).offers.length).toBe(0);
      expect((await buyerFinds(buyerPage, 'Пакетный сыр')).offers.length).toBe(0);
      expect((await buyerFinds(buyerPage, 'Пакетное масло')).offers.length).toBe(0);
    } finally {
      await buyer.close();
    }
  });
});

test('publishing all ready drafts returns to showcase with Add more action and repeat/reload does not duplicate', async ({ page }) => {
  const sellerPhone = '+77000996102';
  await withSeller(page, sellerPhone, [], async () => {
    await openTextReview(page, 'Пакетная сметана 950 за шт\nПакетный айран 520 за л');
    const ready = page.locator('[data-testid^="text-batch-select-"]');
    await expect(ready).toHaveCount(2);
    await expect(ready.nth(0)).toBeChecked();
    await expect(ready.nth(1)).toBeChecked();
    await expect(page.getByTestId('text-drafts-batch-publish')).toContainText('Проверить и опубликовать · 2');

    await page.getByTestId('text-drafts-batch-publish').click();
    await expect(page).toHaveURL(/\/seller\/change-sets\/[0-9a-f-]+/);
    const confirm = page.getByRole('button', { name: 'Подтвердить и опубликовать' });
    await confirm.dblclick();
    await expect(page).toHaveURL(/\/seller(\?.*)?$/);
    await expect(page.getByText('Пакетная сметана').first()).toBeVisible();
    await expect(page.getByText('Пакетный айран').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Добавить ещё' })).toBeVisible();
    expect(await offerCount(sellerPhone)).toBe(2);

    await page.reload();
    await expect(page.getByText('Пакетная сметана').first()).toBeVisible();
    await expect(page.getByText('Пакетный айран').first()).toBeVisible();
    expect(await offerCount(sellerPhone)).toBe(2);
  });
});

test('batch review fits 360 px and 320 px with 200 percent text', async ({ page }) => {
  const sellerPhone = '+77000996103';
  await withSeller(page, sellerPhone, [], async () => {
    await openTextReview(page, 'Пакетная сметана 950 за шт\nПакетный айран 520 за л');
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth + 1,
    )).toBe(true);

    await page.setViewportSize({ width: 320, height: 800 });
    await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth + 1,
    )).toBe(true);
  });
});
