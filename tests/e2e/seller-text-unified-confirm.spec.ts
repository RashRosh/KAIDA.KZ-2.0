import { randomInt } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';

async function checkWidth(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  const enlarged = width === 320
    ? await page.addStyleTag({ content: 'html { font-size: 32px !important; }' })
    : null;
  expect(await page.evaluate(() => {
    const scrollers = [...document.querySelectorAll('.ph, .ph > main, .ph > .foot')];
    return document.documentElement.scrollWidth <= window.innerWidth
      && scrollers.every((element) => element.scrollWidth <= element.clientWidth);
  })).toBe(true);
  await enlarged?.evaluate((element) => { element.parentNode?.removeChild(element); });
}

test('reviews, recovers and confirms a mixed text selection in one pass', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'mobile RU');
  const phone = `+770008${randomInt(10_000, 100_000)}`;
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const seller = 'SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = $1';
  try {
    const issued = await page.request.post('/api/auth/otp/request', { data: { phone } });
    expect(issued.status()).toBe(201);
    const { challenge, delivery } = await issued.json();
    expect((await page.request.post('/api/auth/otp/verify', { data: { challengeId: challenge.id, code: delivery.code } })).ok()).toBe(true);
    expect((await page.request.post('/api/seller/setup', { data: {
      seller: { displayName: 'Продавец' },
      location: { name: 'Точка А', type: 'shop', addressText: 'Алматы' },
    } })).ok()).toBe(true);
    const { rows: [{ id: pointId, seller_id: sellerId }] } = await pool.query(
      `SELECT id, seller_id FROM locations WHERE seller_id IN (${seller})`, [phone],
    );

    async function addOffer(title: string, price: string) {
      const { rows: [{ id }] } = await pool.query(`
        INSERT INTO offers (seller_id, location_id, title, title_search, card_id, price_amount, price_currency,
          price_unit_code, pack_amount, pack_unit, status, last_confirmed_at)
        VALUES ($1, $2, $3, lower($3), gen_random_uuid(), $4, 'KZT', 'package', '400', 'g', 'active', now()) RETURNING id
      `, [sellerId, pointId, title, price]);
      return id as string;
    }
    const priceId = await addOffer('Пельмени', '1400');
    const offId = await addOffer('Сметана', '1200');
    const cleanDraft = 'Картофель';
    await page.goto(`/seller/text-input?point=${pointId}`);
    await page.getByLabel('Список товаров').fill(
      `${cleanDraft} 250 за кг. Укроп 300. Пельмени 1500 за упаковку 400 г. Сметана нет.`,
    );
    await page.getByRole('button', { name: 'Разобрать в черновики' }).click();
    const action = page.getByTestId('text-proposal-submit');
    const draft = page.getByRole('checkbox', { name: `Выбрать «${cleanDraft}» для публикации` });
    const price = page.getByTestId(`held-candidate-${priceId}`).getByRole('radio');
    const off = page.getByTestId(`availability-row-${offId}`).getByRole('checkbox');
    await expect(action).toHaveText('Проверить изменения · 3');
    await expect(page.getByTestId('text-proposal-bar')).toContainText('Новые: 1 · Цены и возврат: 1 · Снять: 1');
    await expect(draft).toBeChecked();
    await expect(price).toHaveAttribute('aria-checked', 'true');
    await expect(off).toBeChecked();
    await checkWidth(page, 360);
    await checkWidth(page, 320);

    // A server conflict clears the changed row and preserves the two unrelated selections.
    await pool.query("UPDATE offers SET price_amount = '1450', revision = revision + 1 WHERE id = $1", [priceId]);
    const conflict = page.waitForResponse((response) => response.url().includes('/proposal?') && response.status() === 409);
    await action.click();
    expect(await (await conflict).json()).toMatchObject({ changed: { held: [0] } });
    await expect(page.getByTestId('text-proposal-bar').getByRole('alert')).toContainText('Некоторые позиции изменились.');
    await expect(action).toHaveText('Проверить изменения · 2');
    await expect(draft).toBeChecked();
    await expect(off).toBeChecked();
    await expect(price).toHaveAttribute('aria-checked', 'false');
    await price.click();

    await action.click();
    await expect(page.getByRole('heading', { name: 'Новые товары · 1' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Изменённые товары · 1' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Скрываемые с витрины · 1' })).toBeVisible();
    await expect(page.getByTestId('text-confirm-summary')).toHaveText('Новые: 1 · Цены и возврат: 1 · Снять: 1 · Затронет 1 точку');
    await expect(page.getByText('1 450 ₸ → 1 500 ₸')).toBeVisible();
    expect((await pool.query('SELECT count(*)::int AS n FROM seller_change_sets WHERE seller_id = $1', [sellerId])).rows[0].n).toBe(1);
    await checkWidth(page, 360);
    await checkWidth(page, 320);

    const confirm = page.getByRole('button', { name: 'Подтвердить', exact: true });
    await expect(confirm).toHaveCount(1);
    await confirm.click();
    await expect(page).toHaveURL(/\/seller\/text-input\/review\?input=/);
    await expect(page.getByTestId('text-review-published')).toContainText('Опубликовано');
    await expect(page.getByTestId('price-applied')).toHaveText('Цена обновлена: 1 500 ₸');
    await expect(page.getByTestId(`availability-row-${offId}`)).toContainText('Выключено по этому списку');
    await expect(page.getByText('Укроп', { exact: true })).toBeVisible();
    const { rows: offers } = await pool.query('SELECT title, status, price_amount FROM offers WHERE seller_id = $1', [sellerId]);
    expect(offers).toHaveLength(3);
    expect(offers).toEqual(expect.arrayContaining([
      { title: cleanDraft, status: 'active', price_amount: '250' },
      { title: 'Пельмени', status: 'active', price_amount: '1500' },
      { title: 'Сметана', status: 'inactive', price_amount: '1200' },
    ]));
  } finally {
    await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${seller}))`, [phone]);
    for (const table of ['seller_change_sets', 'offer_drafts', 'offers', 'seller_verified_phones', 'locations']) {
      await pool.query(`DELETE FROM ${table} WHERE seller_id IN (${seller})`, [phone]);
    }
    await pool.query('DELETE FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164 = $1)', [phone]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164 = $1)', [phone]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164 = $1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164 = $1', [phone]);
    await pool.end();
  }
});
