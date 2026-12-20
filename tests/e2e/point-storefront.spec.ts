import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { offerTitleSearchText } from '../../src/modules/offers/title/offer-title';

// B-POINT-STOREFRONT (Issue #217, slice 1): B08 point link -> /points/[id] storefront,
// visibility/isolation, unavailable privacy, seller preview inertness, RU/KK, 360px & 320px+200% layout.

async function withPool<T>(run: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try { return await run(pool); } finally { await pool.end(); }
}

const ids = {
  user: randomUUID(),
  seller: randomUUID(),
  locA1: randomUUID(),
  locA2: randomUUID(),
  locEmpty: randomUUID(),
  offer1: randomUUID(),
  offer2: randomUUID(),
  offerInactive: randomUUID(),
  offerOtherLoc: randomUUID(),
  offerEmptyLoc: randomUUID(),
};

test.beforeAll(async () => {
  await withPool(async (pool) => {
    await pool.query(
      'INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, now())',
      [ids.user, `+7700881${String(Date.now()).slice(-4)}`],
    );
    await pool.query(
      'INSERT INTO sellers (id, display_name) VALUES ($1, $2)',
      [ids.seller, 'Ферма Алматы'],
    );
    await pool.query(
      'INSERT INTO seller_verified_phones (seller_id, phone_e164, verified_at) VALUES ($1, $2, now())',
      [ids.seller, '+77005551122'],
    );
    await pool.query(
      `INSERT INTO locations (id, seller_id, name, address_text, type, latitude, longitude, phone_e164, whatsapp_phone_e164, telegram_username, telegram_verified_at, opening_hours_needs_review)
       VALUES
         ($1, $4, 'Павильон 14 · Зелёный базар', 'Алматы, ул. Жибек Жолы, 53', 'pavilion', 43.264, 76.957, '+77005551122', '+77005551122', 'ferma_almaty', now(), false),
         ($2, $4, 'Вторая точка Алатау', 'Алматы, ул. Абая, 50', 'shop', NULL, NULL, NULL, NULL, NULL, NULL, false),
         ($3, $4, 'Секретная пустая точка', 'Алматы, приватный адрес 99', 'shop', NULL, NULL, '+77005551122', NULL, NULL, NULL, false)`,
      [ids.locA1, ids.locA2, ids.locEmpty, ids.seller],
    );
    // seller-tg-contact (D-1 = A): the point shows the Seller's bot-linked Telegram.
    await pool.query(
      'INSERT INTO seller_telegram_contacts (seller_id, telegram_user_id, telegram_username, linked_at, username_checked_at, updated_at) VALUES ($1, $2, $3, now(), now(), now())',
      [ids.seller, 7700881001, 'ferma_almaty'],
    );

    const rows = [
      { id: ids.offer1, loc: ids.locA1, title: 'Помидоры розовые', price: '1450', status: 'active', age: '1 hour', wsPrice: null, wsCount: null, wsContainer: null },
      { id: ids.offer2, loc: ids.locA1, title: 'Огурцы хрустящие', price: '890', status: 'active', age: '3 hours', wsPrice: '720', wsCount: 1, wsContainer: 'box' },
      { id: ids.offerInactive, loc: ids.locA1, title: 'Скрытый огурец', price: '500', status: 'inactive', age: '30 minutes', wsPrice: null, wsCount: null, wsContainer: null },
      { id: ids.offerOtherLoc, loc: ids.locA2, title: 'Товар другой точки', price: '990', status: 'active', age: '10 minutes', wsPrice: null, wsCount: null, wsContainer: null },
      { id: ids.offerEmptyLoc, loc: ids.locEmpty, title: 'Выключенный товар пустой точки', price: '400', status: 'inactive', age: '10 minutes', wsPrice: null, wsCount: null, wsContainer: null },
    ];
    for (const r of rows) {
      await pool.query(
        `INSERT INTO offers (id, product_id, seller_id, location_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at, created_at, updated_at, title, title_search, card_id, wholesale_price_amount, wholesale_batch_count, wholesale_container, wholesale_per_container)
         VALUES ($1, NULL, $2, $3, $4, 'KZT', 'kg', $5, now() - $6::interval, now(), now(), $7, $8, gen_random_uuid(), $9, $10, $11, $12)`,
        [
          r.id,
          ids.seller,
          r.loc,
          r.price,
          r.status,
          r.age,
          r.title,
          offerTitleSearchText(r.title),
          r.wsPrice,
          r.wsCount,
          r.wsContainer,
          r.wsPrice ? '10' : null,
        ],
      );
    }
  });
});

test.afterAll(async () => {
  await withPool(async (pool) => {
    await pool.query('DELETE FROM offers WHERE seller_id = $1', [ids.seller]);
    await pool.query('DELETE FROM locations WHERE seller_id = $1', [ids.seller]);
    await pool.query('DELETE FROM seller_verified_phones WHERE seller_id = $1', [ids.seller]);
    await pool.query('DELETE FROM sellers WHERE id = $1', [ids.seller]);
    await pool.query('DELETE FROM users WHERE id = $1', [ids.user]);
  });
});

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test('B08 point link opens /points/[id] storefront, isolates point offers, navigates back, stays inert in seller preview, and fits 360px + 320px 200%', async ({ page }) => {
  const captureDir = process.env.POINT_SCREENSHOT_DIR;
  if (captureDir) await mkdir(captureDir, { recursive: true });

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`/offers/${ids.offer1}`);

  const pointLink = page.getByTestId('offer-point-link');
  await expect(pointLink).toBeVisible();
  await expect(pointLink).toHaveAttribute('href', `/points/${ids.locA1}`);
  await expect(pointLink).toContainText('Павильон 14 · Зелёный базар');
  const linkBox = await pointLink.boundingBox();
  expect(Math.round(linkBox?.height ?? 0)).toBeGreaterThanOrEqual(44);

  await expect(page.getByTestId('offer-seller')).toHaveAttribute('href', `/sellers/${ids.seller}`);

  if (captureDir) {
    await page.screenshot({ path: `${captureDir}/b08-point-link-360.png`, fullPage: true });
  }

  // Navigate to point storefront
  await pointLink.click();
  await expect(page).toHaveURL(new RegExp(`/points/${ids.locA1}$`));

  await expect(page.getByTestId('point-storefront-name')).toHaveText('Павильон 14 · Зелёный базар');
  await expect(page.getByTestId('point-storefront-address')).toContainText('Алматы, ул. Жибек Жолы, 53');
  await expect(page.getByTestId('point-storefront-seller')).toHaveText('Ферма Алматы');
  await expect(page.getByTestId('point-storefront-hours')).toBeVisible();
  await expect(page.getByTestId('point-storefront-contacts').locator('a')).toHaveCount(3);
  await expect(page.getByTestId('point-storefront-route')).toHaveAttribute('href', `/api/offers/${ids.offer1}/route`);

  await expect(page.getByTestId('point-storefront-count')).toHaveText('Товары в этой точке · 2');
  const cards = page.getByTestId('point-storefront-offer');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('Помидоры розовые');
  await expect(cards.nth(1)).toContainText('Огурцы хрустящие');
  await expect(cards.nth(1)).toContainText('ОПТ');

  // Isolation: inactive & other point's offers must not appear
  await expect(page.locator('body')).not.toContainText('Скрытый огурец');
  await expect(page.locator('body')).not.toContainText('Товар другой точки');
  await assertNoHorizontalOverflow(page);

  if (captureDir) {
    await page.screenshot({ path: `${captureDir}/point-storefront-360.png`, fullPage: true });
  }

  // 320px + 200% text check (§18.4)
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  await assertNoHorizontalOverflow(page);
  if (captureDir) {
    await page.screenshot({ path: `${captureDir}/point-storefront-320-200pct.png`, fullPage: true });
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await page.setViewportSize({ width: 360, height: 780 });

  // Open second offer from storefront and navigate back
  await cards.nth(1).getByRole('link', { name: 'Огурцы хрустящие' }).click();
  await expect(page).toHaveURL(new RegExp(`/offers/${ids.offer2}$`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/points/${ids.locA1}$`));

  // Back button on storefront returns to original offer
  await page.getByTestId('point-storefront-back').click();
  await expect(page).toHaveURL(new RegExp(`/offers/${ids.offer1}$`));

  // Seller post-publication preview keeps point name non-interactive
  await page.goto(`/offers/${ids.offer1}?preview=1&return=/seller`);
  await expect(page.getByTestId('offer-point-link')).toHaveCount(0);
  await expect(page.getByTestId('offer-seller')).toHaveJSProperty('tagName', 'P');
  await expect(page.getByTestId('offer-seller')).toHaveText('Ферма Алматы');
  await expect(page.locator('body')).toContainText('Павильон 14 · Зелёный базар');
});

test('unavailable point leaks no metadata, KK locale works, and guest heart opens auth modal', async ({ page, context }) => {
  const captureDir = process.env.POINT_SCREENSHOT_DIR;

  await page.setViewportSize({ width: 360, height: 780 });
  // Empty point (0 active offers) -> unavailable, no metadata leaked
  await page.goto(`/points/${ids.locEmpty}`);
  await expect(page.getByTestId('point-storefront-unavailable')).toBeVisible();
  await expect(page.getByTestId('point-storefront-unavailable')).toContainText('Точка недоступна');
  await expect(page.locator('body')).not.toContainText('Секретная пустая точка');
  await expect(page.locator('body')).not.toContainText('приватный адрес 99');
  await expect(page.locator('body')).not.toContainText('Ферма Алматы');
  if (captureDir) {
    await page.screenshot({ path: `${captureDir}/point-unavailable-360.png`, fullPage: true });
  }

  // Invalid UUID -> unavailable
  await page.goto('/points/not-a-uuid');
  await expect(page.getByTestId('point-storefront-unavailable')).toBeVisible();

  // Kazakh locale
  await context.addCookies([{ name: 'kaida_locale', value: 'kk', url: new URL(page.url()).origin }]);
  await page.goto(`/points/${ids.locA1}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Нүкте витринасы');
  await expect(page.getByTestId('point-storefront-count')).toHaveText('Осы нүктедегі тауарлар · 2');

  // Guest heart opens auth dialog
  await page.getByTestId('favourite-heart').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
