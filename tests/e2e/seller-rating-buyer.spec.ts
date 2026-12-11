import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { buyerRatingFixture } from '../support/seller-rating-buyer-fixture';

async function expectNoHorizontalOverflow(page: Page, width: number) {
  const viewport = await page.evaluate(() => ({
    contentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(viewport.viewportWidth).toBe(width);
  expect(viewport.contentWidth).toBeLessThanOrEqual(viewport.viewportWidth);
}

test('buyer sees the seller rating on the offer and point after five reviews', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Seller rating 2б is delivered on mobile.');

  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const fixture = buyerRatingFixture(pool);
  try {
    await fixture.create(new Date());
    await fixture.answer('matched', true);
    await fixture.answer('matched', false);
    await fixture.answer('matched', false);
    await fixture.answer('problem', true);

    const offer = `/offers/${fixture.offerId}`;
    const point = `/points/${fixture.pointId}`;
    const rating = page.getByTestId('buyer-seller-rating');

    for (const url of [offer, point]) {
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto(url);
      await expect(rating).toHaveText('Продавец · Оценок пока мало');
      await expect(rating.locator('strong, svg')).toHaveCount(0);
      await expectNoHorizontalOverflow(page, 360);
    }

    await fixture.answer('matched', true);

    for (const url of [offer, point]) {
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto(url);
      await expect(rating).toHaveText('Всё совпало у 75% покупателей · 5 оценок');
      await expect(rating.locator('strong')).toHaveText('75%');
      await expect(rating.locator('svg')).toHaveCount(0);
      await expectNoHorizontalOverflow(page, 360);
      await page.setViewportSize({ width: 320, height: 800 });
      await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
      await expect(rating).toHaveCSS('font-size', '28px');
      await expectNoHorizontalOverflow(page, 320);
    }

    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`${offer}?preview=1&return=/seller`);
    await expect(page.getByRole('link', { name: 'Вернуться к карточке' })).toBeVisible();
    await expect(rating).toHaveText('Всё совпало у 75% покупателей · 5 оценок');

    await page.goto('/');
    const search = page.getByRole('searchbox');
    await search.fill(fixture.title);
    await search.press('Enter');
    const result = page.getByRole('article', { name: fixture.title });
    await expect(result).toContainText(fixture.title);
    await expect(result).not.toContainText(/75%|оценок/i);
    await expect(rating).toHaveCount(0);
  } finally {
    try {
      await fixture.remove();
    } finally {
      await pool.end();
    }
  }
});
