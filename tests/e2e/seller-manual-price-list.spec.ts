import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'S-MANUAL-PRICE-LIST is a mobile RU acceptance.');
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

async function withSeller(page: Page, phone: string, run: (pool: Pool, sellerId: string, pointId: string) => Promise<void>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const phones = [phone];
  try {
    await cleanup(pool, phones);
    await signIn(page.request, phone);
    const seller = await pool.query<{ id: string }>(
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'Прайс-лист продавец' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    const sellerId = seller.rows[0]!.id;
    const point = await pool.query<{ id: string }>(
      "INSERT INTO locations (seller_id, name, address_text, type, latitude, longitude) VALUES ($1, 'Прайс-лист точка', 'Алматы', 'shop', 43.25, 76.95) RETURNING id",
      [sellerId],
    );
    await run(pool, sellerId, point.rows[0]!.id);
  } finally {
    await cleanup(pool, phones).catch(() => undefined);
    await pool.end();
  }
}

async function addOffer(pool: Pool, sellerId: string, pointId: string, title: string, price: string, status = 'active') {
  await pool.query(
    `INSERT INTO offers (seller_id, location_id, title, title_search, card_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
     VALUES ($1, $2, $3, lower($3), gen_random_uuid(), $4, 'KZT', 'kg', $5, now())`,
    [sellerId, pointId, title, price, status],
  );
}

function assertNoOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

test('Showcase opens the price list directly and guards unsaved edits on exit', async ({ page }) => {
  const phone = '+77000996201';
  await withSeller(page, phone, async (pool, sellerId, pointId) => {
    await addOffer(pool, sellerId, pointId, 'Прайс товар один', '1000');
    await addOffer(pool, sellerId, pointId, 'Прайс товар два', '1000');
    await addOffer(pool, sellerId, pointId, 'Прайс товар три', '800', 'inactive');

    await page.goto('/seller');
    const nav = page.getByRole('navigation', { name: 'Разделы кабинета' });
    const pricesLink = nav.getByRole('link', { name: 'Цены', exact: true });
    await expect(pricesLink).toHaveAttribute('href', '/seller/price-list');
    await pricesLink.click();
    await expect(page).toHaveURL(/\/seller\/price-list$/);
    await expect(nav.getByRole('link', { name: 'Цены', exact: true })).toHaveAttribute('aria-current', 'page');

    // UI-19-01 & UI-19-03: dirty-exit guard on Back protects unsaved price edits
    const priceInput = page.getByLabel('Цена товара «Прайс товар один» в тенге');
    await priceInput.fill('1150');
    await page.getByRole('button', { name: 'Назад' }).click();
    const discard = page.getByRole('alertdialog');
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Продолжить правку', exact: true }).click();
    await expect(discard).toHaveCount(0);
    await expect(priceInput).toHaveValue('1150');

    // Dirty-nav guard also intercepts 5-item Nav links & central «Добавить» button
    await page.getByTestId('nav-add-product').click();
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Продолжить правку', exact: true }).click();
    await expect(discard).toHaveCount(0);
    await expect(priceInput).toHaveValue('1150');

    await nav.getByRole('link', { name: 'Точки', exact: true }).click();
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Выйти без сохранения', exact: true }).click();
    await expect(page).toHaveURL(/\/seller\/points$/);

    await page.goto('/seller/more');
    await expect(page.getByText('Добавить списком', { exact: true })).toHaveCount(0);
  });
});

test('three-row review publishes price and availability changes', async ({ page }) => {
  const phone = '+77000996202';
  await withSeller(page, phone, async (pool, sellerId, pointId) => {
    await addOffer(pool, sellerId, pointId, 'Прайс товар один', '1000');
    await addOffer(pool, sellerId, pointId, 'Прайс товар два', '1000');
    await addOffer(pool, sellerId, pointId, 'Прайс товар три', '800', 'inactive');

    await page.goto('/seller/price-list');
    await page.getByLabel('Цена товара «Прайс товар один» в тенге').fill('1250');
    await page.getByLabel('Наличие товара «Прайс товар два»').click();
    const thirdPrice = page.getByLabel('Цена товара «Прайс товар три» в тенге');
    await expect(thirdPrice).toBeDisabled();
    await page.getByLabel('Наличие товара «Прайс товар три»').click();
    await expect(thirdPrice).toBeEnabled();
    await thirdPrice.fill('920');

    await expect(page.getByTestId('price-list-submit')).toContainText('Проверить изменения · 3');
    await page.getByTestId('price-list-submit').click();
    await expect(page).toHaveURL(/\/seller\/change-sets\/[0-9a-f-]+/);
    await expect(page.getByText(/Прайс товар один/)).toBeVisible();
    await expect(page.getByText(/Прайс товар два/)).toBeVisible();
    await expect(page.getByText(/Прайс товар три/)).toBeVisible();
    await expect(page.getByText(/→/).first()).toBeVisible();

    await page.getByRole('button', { name: 'Подтвердить и опубликовать' }).click();
    await expect(page).toHaveURL(/\/seller(\?.*)?$/);
    await expect(page.getByText(/1\s?250/).first()).toBeVisible();

    const offers = await pool.query<{ title: string; price_amount: string; status: string }>(
      'SELECT title, price_amount::text, status FROM offers WHERE seller_id=$1 ORDER BY title',
      [sellerId],
    );
    expect(offers.rows).toEqual([
      { title: 'Прайс товар два', price_amount: '1000', status: 'inactive' },
      { title: 'Прайс товар один', price_amount: '1250', status: 'active' },
      { title: 'Прайс товар три', price_amount: '920', status: 'active' },
    ]);
  });
});

test('N=1 review and 360/320 plus 200% layouts have no horizontal overflow', async ({ page }) => {
  const phone = '+77000996203';
  await withSeller(page, phone, async (pool, sellerId, pointId) => {
    await addOffer(pool, sellerId, pointId, 'Прайс одиночка', '1000');

    await page.goto('/seller/price-list');
    await page.getByLabel('Цена товара «Прайс одиночка» в тенге').fill('1175');
    await expect(page.getByTestId('price-list-submit')).toContainText('Проверить изменения · 1');
    await page.getByTestId('price-list-submit').click();
    await expect(page).toHaveURL(/\/seller\/change-sets\/[0-9a-f-]+/);
    await page.getByRole('button', { name: 'Подтвердить и опубликовать' }).click();
    await expect(page).toHaveURL(/\/seller(\?.*)?$/);

    await page.goto('/seller/price-list');
    expect(await assertNoOverflow(page)).toBe(true);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
    expect(await assertNoOverflow(page)).toBe(true);

    const updated = await pool.query<{ price_amount: string }>(
      "SELECT price_amount::text FROM offers WHERE seller_id=$1 AND title='Прайс одиночка'",
      [sellerId],
    );
    expect(updated.rows[0]!.price_amount).toBe('1175');
  });
});
