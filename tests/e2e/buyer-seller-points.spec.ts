import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import { testDatabaseUrl } from '../integration/database';
import { buyerRatingFixture } from '../support/seller-rating-buyer-fixture';

if (process.env.SELLER_POINTS_SCREENSHOT_DIR) {
  test.use({ deviceScaleFactor: 2 });
}

async function expectTouchTarget(target: Locator, minHeight = 44) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(44);
  expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(minHeight);
}

async function checkLayouts(page: Page, screen: string, targets: Locator[], minHeight = 44) {
  const captureDir = process.env.SELLER_POINTS_SCREENSHOT_DIR;
  if (captureDir) await mkdir(captureDir, { recursive: true });

  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const zoom = width === 320 ? await page.addStyleTag({ content: 'html { font-size: 32px !important; }' }) : null;
    if (zoom) await expect(page.locator('html')).toHaveCSS('font-size', '32px');

    for (const target of targets) await expectTouchTarget(target, minHeight);
    const geometry = await page.evaluate((expectedWidth) => {
      const visibleCopy = document.querySelectorAll('main h2, main h3, main h4, header h1, [data-testid="seller-point-row"] p');
      return {
        viewportWidth: window.innerWidth,
        overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        exceedsViewport: document.documentElement.scrollWidth > window.innerWidth,
        clipped: Array.from(visibleCopy).filter((element) => (
          element.scrollWidth > element.clientWidth + 1 || element.getBoundingClientRect().right > expectedWidth
        )).map((element) => element.textContent),
      };
    }, width);
    expect(geometry).toEqual({ viewportWidth: width, overflow: 0, exceedsViewport: false, clipped: [] });

    const meta = page.getByTestId('seller-point-row').last().getByTestId('opening-hours');
    if (await meta.count()) {
      const aligned = await meta.evaluate((status, expectedWidth) => {
        const hours = status.getBoundingClientRect();
        const count = status.nextElementSibling!.getBoundingClientRect();
        const beside = count.left >= hours.right && Math.abs(count.top - hours.top) <= 1;
        const below = count.top >= hours.bottom;
        const mainWidth = status.closest('main')?.getBoundingClientRect().width ?? 0;
        return expectedWidth === 360 && mainWidth >= 360 ? beside : beside || below;
      }, width);
      expect(aligned).toBe(true);
    }

    if (captureDir) {
      const fullHeight = await page.locator('main').evaluate((main) => window.innerHeight + main.scrollHeight - main.clientHeight);
      await page.setViewportSize({ width, height: fullHeight });
      await page.screenshot({ path: join(captureDir, `${screen}-${width}${zoom ? '-200pct' : ''}.png`), fullPage: true });
    }
    if (zoom) await zoom.evaluate((element) => element.parentNode?.removeChild(element));
  }
  await page.setViewportSize({ width: 360, height: 800 });
}

test('buyer opens seller points from an offer, switches point storefronts, and returns by history', async ({ page, context }) => {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const fixture = buyerRatingFixture(pool);
  const secondPoint = randomUUID();
  const thirdPoint = randomUUID();
  const hiddenPoint = randomUUID();
  const now = new Date();
  const sellerUrl = `/sellers/${fixture.sellerId}`;
  const offerUrl = `/offers/${fixture.offerId}`;
  const pointUrl = `/points/${fixture.pointId}`;
  const sellerName = 'Фермерское хозяйство Алатау';
  const privateContact = 'seller_points_private_contact';

  try {
    await fixture.create(now);
    await pool.query('UPDATE sellers SET display_name = $2, telegram_username = $3 WHERE id = $1', [fixture.sellerId, sellerName, privateContact]);
    await pool.query('UPDATE locations SET latitude = 43.214567, longitude = 76.914567 WHERE id = $1', [fixture.pointId]);
    for (let i = 0; i < 5; i++) await fixture.answer('matched', true);
    await pool.query(
      `INSERT INTO locations (id, seller_id, name, address_text, type, opening_hours)
       VALUES ($1, $4, 'Павильон 14 · Зелёный базар', 'Алматы, ул. Жибек Жолы, 53', 'pavilion', $5),
              ($2, $4, 'Лавка на Абая', 'Алматы, ул. Абая, 54', 'shop', $5),
              ($3, $4, 'Скрытая торговая точка', 'Скрытый адрес', 'shop', $5)`,
      [secondPoint, thirdPoint, hiddenPoint, fixture.sellerId, unsetOpeningHours()],
    );
    await pool.query(
      `INSERT INTO offers (seller_id, location_id, card_id, price_amount, price_currency, price_unit_code,
                           status, last_confirmed_at, title, title_search)
       SELECT $1, point.id, gen_random_uuid(), 900, 'KZT', 'kg', 'active', $4::timestamptz - interval '1 hour', 'Помидоры', 'помидоры'
       FROM (VALUES ($2::uuid, 2), ($3::uuid, 5)) AS point(id, quantity)
       CROSS JOIN LATERAL generate_series(1, point.quantity)`,
      [fixture.sellerId, secondPoint, thirdPoint, now],
    );

    await page.goto(offerUrl);
    const offerSeller = page.getByTestId('offer-seller');
    await expect(offerSeller).toHaveAccessibleName(`Торговые точки продавца «${sellerName}»`);
    await expect(offerSeller).toHaveAttribute('href', sellerUrl);
    await checkLayouts(page, 'offer-seller-link', [offerSeller]);
    await offerSeller.click();
    await expect(page).toHaveURL(new RegExp(`${sellerUrl}$`));

    const back = page.getByTestId('seller-points-back');
    await back.click();
    await expect(page).toHaveURL(new RegExp(`${offerUrl}$`));
    await offerSeller.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Точки продавца');
    await expect(page.getByTestId('seller-points-name')).toHaveText(sellerName);
    await expect(page.getByTestId('buyer-seller-rating')).toHaveText('Всё совпало у 100% покупателей · 5 оценок');
    await expect(page.getByTestId('seller-points-count')).toHaveText('Торговые точки · 3');

    const rows = page.getByTestId('seller-point-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('· 1 товар');
    await expect(rows.nth(1)).toContainText('· 5 товаров');
    await expect(rows.nth(2)).toContainText('· 2 товара');
    await expect(rows.nth(2)).toContainText('Павильон 14 · Зелёный базар');
    await expect(rows.nth(2)).toContainText('Алматы, ул. Жибек Жолы, 53');
    await expect(rows.nth(2).getByTestId('opening-hours')).toHaveText('Режим работы не указан');
    const html = await (await page.request.get(sellerUrl)).text();
    for (const privateValue of [privateContact, '43.214567', '76.914567', hiddenPoint, 'Скрытая торговая точка']) {
      expect(html).not.toContain(privateValue);
    }

    await checkLayouts(page, 'seller-points', await rows.all(), 56);
    await expectTouchTarget(back);
    await rows.first().click();
    await expect(page).toHaveURL(new RegExp(`${pointUrl}$`));
    const storefrontSeller = page.getByTestId('point-storefront-seller');
    await expect(storefrontSeller).toHaveAttribute('href', sellerUrl);
    await checkLayouts(page, 'point-storefront-seller-link', [storefrontSeller]);
    await storefrontSeller.click();
    await expect(page).toHaveURL(new RegExp(`${sellerUrl}$`));
    await back.click();
    await expect(page).toHaveURL(new RegExp(`${pointUrl}$`));
    await storefrontSeller.click();
    await rows.nth(2).click();
    await expect(page).toHaveURL(new RegExp(`/points/${secondPoint}$`));
    await page.getByTestId('point-storefront-back').click();
    await expect(page).toHaveURL(new RegExp(`${sellerUrl}$`));

    await page.goto(`${offerUrl}?preview=1&return=/seller`);
    await expect(offerSeller).toHaveText(sellerName);
    await expect(offerSeller).toHaveJSProperty('tagName', 'P');

    await context.addCookies([{ name: 'kaida_locale', value: 'kk', url: new URL(page.url()).origin }]);
    await page.goto(sellerUrl);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Сатушының нүктелері');
    await expect(page.getByTestId('seller-points-count')).toHaveText('Сауда нүктелері · 3');
    await expect(rows.nth(2)).toContainText('· 2 тауар');
    await checkLayouts(page, 'seller-points-kk', await rows.all(), 56);
    await back.click();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    try {
      await pool.query('DELETE FROM offers WHERE location_id = ANY($1::uuid[])', [[secondPoint, thirdPoint]]);
      await pool.query('DELETE FROM locations WHERE id = ANY($1::uuid[])', [[secondPoint, thirdPoint, hiddenPoint]]);
      await fixture.remove();
    } finally {
      await pool.end();
    }
  }
});

test('unavailable sellers share one state and direct-visit Back goes to search', async ({ page }) => {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const sellerId = randomUUID();
  const name = 'Скрытое хозяйство';
  const address = 'Секретная улица';
  try {
    await pool.query('INSERT INTO sellers (id, display_name) VALUES ($1, $2)', [sellerId, name]);
    await pool.query(
      `INSERT INTO locations (seller_id, name, address_text, type) VALUES ($1, 'Пустая точка', $2, 'shop')`,
      [sellerId, address],
    );

    const state = page.getByTestId('seller-points-unavailable');
    const toSearch = page.getByRole('link', { name: 'К поиску' });
    const back = page.getByTestId('seller-points-back');
    for (const id of [sellerId, randomUUID(), 'invalid-id']) {
      const response = await page.goto(`/sellers/${id}`);
      const html = await response!.text();
      await expect(state.getByRole('heading')).toHaveText('Продавец недоступен');
      for (const privateValue of [name, address, 'Пустая точка']) expect(html).not.toContain(privateValue);
      await expect(page.getByTestId('buyer-seller-rating')).toHaveCount(0);
      await expect(page.getByTestId('seller-point-row')).toHaveCount(0);
      await expect(toSearch).toHaveAttribute('href', '/');
    }
    await checkLayouts(page, 'seller-points-unavailable', [back, toSearch]);
    await back.click();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    try {
      await pool.query('DELETE FROM locations WHERE seller_id = $1', [sellerId]);
      await pool.query('DELETE FROM sellers WHERE id = $1', [sellerId]);
    } finally {
      await pool.end();
    }
  }
});
