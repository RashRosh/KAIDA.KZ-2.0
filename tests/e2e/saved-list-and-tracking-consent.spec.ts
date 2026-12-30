import { expect, test, type Page } from '@playwright/test';
import { templateOpeningHours } from '../../src/modules/locations/hours/opening-hours';

// CJM 24.11 #3 + Issue #227 (docs/slices/saved-list-and-tracking-consent):
// 1) Explicit confirmation modal before PUT /api/interests/{productId} (Cancel/Escape/backdrop = 0 PUT;
//    guest OTP returns to confirmation modal instead of auto-PUT).
// 2) Unified «Сохранённое» screen at /favourites combining saved offers (B09/B10) and tracked products,
//    plus 2x screenshots at 360 px and 320 px + 200%.

async function assertNoClipping(page: Page, selector?: string) {
  const issues = await page.evaluate((sel) => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    const roots = sel ? Array.from(document.querySelectorAll(sel)) : Array.from(document.querySelectorAll('header, main'));
    for (const root of roots) {
      for (const el of root.querySelectorAll('h1, h2, h3, p, button, a, span')) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0) continue;
        if (rect.right > window.innerWidth + 1) {
          problems.push(`right edge overflow on ${el.tagName}: ${rect.right} > ${window.innerWidth}`);
        }
        if (el.scrollWidth > el.clientWidth + 1) {
          problems.push(`clipped text on ${el.tagName} ("${el.textContent?.slice(0, 30)}"): ${el.scrollWidth} > ${el.clientWidth}`);
        }
      }
    }
    return problems;
  }, selector);
  expect(issues).toEqual([]);
}

async function capture(page: Page, info: { outputPath: (name: string) => string }, name: string, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  if (fullPage) {
    await page.addStyleTag({
      content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>main.body{overflow:visible!important;flex:none}',
    });
  }
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage, animations: 'disabled' });
}

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Saved list & tracking consent UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('B08 tracking confirmation: Cancel/Escape send 0 PUT; Confirm sends 1 PUT; active toggle removes', async ({ page }, info) => {
  // Find a real seeded offer via search API
  const searchRes = await page.request.get('/api/search?q=%D0%91%D0%B0%D1%80%D0%B0%D0%BD%D0%B8%D0%BD%D0%B0&locale=ru');
  expect(searchRes.ok()).toBe(true);
  const searchData = (await searchRes.json()) as { offers: Array<{ id: string; product: { id: string; name: string } }> };
  const target = searchData.offers.find((o) => o.product.id !== null);
  expect(target).toBeTruthy();

  let putCount = 0;
  let deleteCount = 0;
  let tracked = false;

  await page.route('**/api/favourites?*', (route) =>
    route.fulfill({ json: { userId: 'f2270000-0000-4000-8000-000000000900', count: 0, favourites: [] } }),
  );
  await page.route('**/api/interests?*', (route) =>
    route.fulfill({
      json: {
        interests: tracked ? [{ product: { id: target!.product.id, name: target!.product.name } }] : [],
      },
    }),
  );
  await page.route(`**/api/interests/${target!.product.id}`, (route) => {
    if (route.request().method() === 'PUT') {
      putCount++;
      tracked = true;
      return route.fulfill({ json: { interest: { product: { id: target!.product.id, name: target!.product.name } } } });
    }
    if (route.request().method() === 'DELETE') {
      deleteCount++;
      tracked = false;
      return route.fulfill({ status: 204, body: '' });
    }
    return route.continue();
  });

  await page.goto(`/offers/${target!.id}`);
  const trackBtn = page.getByTestId('offer-track-button');
  await expect(trackBtn).toBeVisible();
  await expect(trackBtn).toHaveAttribute('aria-pressed', 'false');

  // 1. Open dialog and cancel -> 0 PUT
  await trackBtn.click();
  const dialog = page.getByTestId('track-confirm-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Добавить товар в подборку?');
  await expect(dialog).toContainText('Уведомления пока не отправляются.');
  await expect(dialog).toHaveAttribute('aria-describedby', /.+/);
  await expect(page.getByTestId('track-confirm-accept')).toHaveText('Добавить в подборку');
  expect(putCount).toBe(0);
  await assertNoClipping(page, '[data-testid="track-confirm-dialog"]');
  await capture(page, info, 'saved-track-confirm-dialog-360', false);

  await page.getByTestId('track-confirm-cancel').click();
  await expect(dialog).toHaveCount(0);
  expect(putCount).toBe(0);
  await expect(trackBtn).toHaveAttribute('aria-pressed', 'false');

  // 2. Open dialog and press Escape -> 0 PUT
  await trackBtn.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(putCount).toBe(0);

  // 3. Open dialog and Confirm -> 1 PUT, active state
  await trackBtn.click();
  await page.getByTestId('track-confirm-accept').click();
  await expect(dialog).toHaveCount(0);
  expect(putCount).toBe(1);
  await expect(trackBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(trackBtn).toContainText('В подборке');

  // 4. Click active button -> DELETE without modal
  await trackBtn.click();
  expect(deleteCount).toBe(1);
  await expect(trackBtn).toHaveAttribute('aria-pressed', 'false');
});

test('Unified «Сохранённое» list shows offers and tracked products together, handles removal and 320 px 200%', async ({ page }, info) => {
  const offerId = 'f2270000-0000-4000-8000-000000000001';
  const prodId1 = 'f2270000-0000-4000-8000-000000000101';
  const prodId2 = 'f2270000-0000-4000-8000-000000000102';
  let interests = [
    { product: { id: prodId1, name: 'Баранина свежая' } },
    { product: { id: prodId2, name: 'Мёд горный' } },
  ];

  await page.route('**/api/favourites?*', (route) =>
    route.fulfill({
      json: {
        userId: 'f2270000-0000-4000-8000-000000000900',
        count: 1,
        favourites: [
          {
            id: 'f2270000-0000-4000-8000-000000000201',
            offerId,
            locationId: 'f2270000-0000-4000-8000-000000000301',
            savedAt: new Date().toISOString(),
            state: 'available',
            offer: {
              id: offerId,
              product: { id: prodId1, name: 'Баранина (лопатка)', nameLocale: 'ru' },
              price: { amount: '3200', currency: 'KZT', unit: 'кг' },
              location: {
                id: 'f2270000-0000-4000-8000-000000000301',
                name: 'Павильон 12',
                addressText: 'ул. Рыскулова, 58',
                openingHours: templateOpeningHours(),
                contacts: { phoneE164: '+77000000001' },
              },
              seller: { id: 'f2270000-0000-4000-8000-000000000401', displayName: 'Айгерим К.' },
              sellerComment: null,
              routeAvailable: true,
              actuality: { days: 0, ageing: false },
              lastConfirmedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
            },
          },
        ],
      },
    }),
  );
  await page.route('**/api/interests?*', (route) => route.fulfill({ json: { interests } }));
  await page.route(`**/api/interests/${prodId2}`, (route) => {
    if (route.request().method() === 'DELETE') {
      interests = interests.filter((i) => i.product.id !== prodId2);
      return route.fulfill({ status: 204, body: '' });
    }
    return route.continue();
  });

  await page.goto('/favourites');
  await expect(page.getByRole('heading', { level: 1, name: 'Сохранённое' })).toBeVisible();
  await expect(page.getByText('3 записи')).toBeVisible();
  await expect(page.getByTestId('saved-offers-section')).toBeVisible();
  await expect(page.getByTestId('saved-products-section')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Сохранённые предложения · 1' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Товары в подборке · 2' })).toBeVisible();

  const prodCard2 = page.getByTestId(`saved-product-${prodId2}`);
  await expect(prodCard2.getByRole('link', { name: 'Найти предложения' })).toHaveAttribute(
    'href',
    `/?q=${encodeURIComponent('Мёд горный')}&product=${prodId2}`,
  );

  await assertNoClipping(page);
  await capture(page, info, 'saved-unified-list-360');

  // Remove tracked product 2 -> count drops to 2
  await prodCard2.getByRole('button', { name: 'Убрать' }).click();
  await expect(prodCard2).toHaveCount(0);
  await expect(page.getByText('2 записи')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Товары в подборке · 1' })).toBeVisible();

  // Stress 320 px + 200%
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'saved-unified-list-320-200pct');
});
