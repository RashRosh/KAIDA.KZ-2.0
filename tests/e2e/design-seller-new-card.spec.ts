import { expect, test, type Page } from '@playwright/test';
import type { OfferDraftView } from '../../src/modules/offers/drafts/offer-draft.contract';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';

// E4 (docs/slices/design-seller-new-card/SLICE_CONTRACT.md): S02 source picker sheets (SourceSheet, AddProductsSheet)
// and S03/S30 new card + draft editor in the new seller cabinet design (mobile RU, 360 px and 320 px + 200%).

const id = (n: number) => `e4000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const point1 = {
  id: id(101),
  name: 'Павильон 12 · Зелёный базар',
  addressText: 'ул. Жибек Жолы, 53',
  type: 'market' as const,
  geo: { latitude: 43.2641, longitude: 76.9532 },
};

const point2 = {
  id: id(102),
  name: 'Магазин на Розыбакиева',
  addressText: 'ул. Розыбакиева, 128',
  type: 'shop' as const,
  geo: null,
};

const sampleDraft: OfferDraftView = {
  id: id(701),
  payload: {
    title: 'Помидоры розовые тепличные',
    productId: null,
    price: '1450',
    unit: { code: 'kg' },
    pack: null,
    sellerComment: 'Свежий утренний привоз, сладкие',
    photoIds: [],
    points: [
      { locationId: point1.id, ownPrice: null },
      { locationId: point2.id, ownPrice: null },
    ],
    wholesaleOnly: false,
    wholesale: {
      amount: '1200',
      batchCount: '2',
      container: 'box',
      containerText: '',
      perContainer: '10',
      needsReview: false,
    },
  },
  createdAt: ago(2),
  updatedAt: ago(1),
};

async function mockSellerBase(page: Page, drafts: OfferDraftView[] = []) {
  await page.route('**/api/seller/me?*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point1, point2] } } }),
  );
  await page.route('**/api/seller/offers?*', (route) => route.fulfill({ json: { offers: [] } }));
  await page.route('**/api/seller/offers', (route) => route.fulfill({ json: { offers: [] } }));
  await page.route('**/api/seller/drafts', (route) => route.fulfill({ json: { drafts } }));
  await page.route('**/api/seller/feedback-summary', (route) =>
    route.fulfill({
      json: {
        summary: {
          periodDays: 7,
          generatedAt: ago(0),
          trackingActive: false,
          points: [],
        },
      },
    }),
  );
  await page.route('**/api/seller/points/details', (route) =>
    route.fulfill({
      json: {
        points: [
          {
            locationId: point1.id,
            contacts: { phone: { e164: '+77011234567', verified: true }, whatsapp: null, telegram: null },
            openingHours: unsetOpeningHours(),
            openingHoursNeedsReview: false,
          },
        ],
        telegramSuggestion: null,
      },
    }),
  );
  await page.route('**/api/catalog/suggestions*', (route) => route.fulfill({ json: { suggestions: [] } }));
}

async function assertNoClipping(page: Page, containerSelector?: string) {
  const issues = await page.evaluate((sel) => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    const roots = sel
      ? [document.querySelector(sel)].filter(Boolean) as Element[]
      : ([document.querySelector('header.bar'), document.querySelector('main'), document.querySelector('.foot')].filter(Boolean) as Element[]);
    for (const root of roots) {
      for (const el of root.querySelectorAll('h1, h2, h3, p, button, a, label, span')) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > window.innerWidth + 1) {
          problems.push(`right edge overflow on ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}"): ${rect.right} > ${window.innerWidth}`);
        }
        const style = getComputedStyle(el);
        const clips = style.overflowX === 'hidden' || style.overflow === 'hidden';
        if (clips && el.scrollWidth > el.clientWidth + 1) {
          problems.push(`clipped text on ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}"): ${el.scrollWidth} > ${el.clientWidth}`);
        }
      }
    }
    return problems;
  }, containerSelector);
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
  test.skip(info.project.name !== 'mobile', 'E4 UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('S02 SourceSheet: renders equal active ways and passes 360 px layout check', async ({ page }, info) => {
  await mockSellerBase(page);
  await page.goto('/seller');
  await page.getByRole('button', { name: 'Добавить или обновить товары' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const manualBtn = dialog.getByRole('button', { name: 'Заполнить вручную' });
  await expect(manualBtn).toBeVisible();
  const textBtn = dialog.getByRole('button', { name: 'Написать списком' });
  await expect(textBtn).toBeVisible();
  await expect(dialog.locator('button:disabled')).toHaveCount(0);
  for (const button of [manualBtn, textBtn]) {
    const h = await button.evaluate((el) => el.getBoundingClientRect().height);
    expect(Math.round(h)).toBeGreaterThanOrEqual(44);
  }

  await assertNoClipping(page, '[role="dialog"]');
  await capture(page, info, 'e4-source-sheet-360', false);
});

test('S02 AddProductsSheet on /seller/points: renders styled point card and options', async ({ page }, info) => {
  await mockSellerBase(page);
  await page.goto('/seller/points');
  await page.getByTestId(`add-products-${point1.id}`).click();

  const sheet = page.getByTestId('add-products-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(point1.addressText)).toBeVisible();
  await expect(sheet.getByTestId('add-products-manual')).toBeVisible();

  await assertNoClipping(page, '[role="dialog"]');
  await capture(page, info, 'e4-add-products-sheet-360', false);
});

test('S03 new card (?new=1): renders styled form, 52 px footer CTA, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSellerBase(page);
  await page.goto('/seller?new=1');

  await expect(page.getByTestId('wholesale-only-switch')).toBeVisible();
  const submitBtn = page.getByRole('button', { name: 'Проверить и опубликовать' });
  await expect(submitBtn).toBeVisible();
  const submitHeight = await submitBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(submitHeight).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e4-new-card-360');

  // 320 px + 200% font size stress check (§18.4)
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e4-new-card-320-200pct');
});

test('S30 draft (?draft=...): renders populated draft with wholesale row, points, and delete draft action', async ({ page }, info) => {
  await mockSellerBase(page, [sampleDraft]);
  await page.goto(`/seller?draft=${sampleDraft.id}`);

  await expect(page.getByTestId('wholesale-row')).toBeVisible();
  await expect(page.getByText('2 из 2 точек')).toBeVisible();
  const deleteDraftBtn = page.getByRole('button', { name: 'Удалить черновик' });
  await expect(deleteDraftBtn).toBeVisible();
  const deleteHeight = await deleteDraftBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(deleteHeight)).toBeGreaterThanOrEqual(44);

  await assertNoClipping(page);
  await capture(page, info, 'e4-draft-360');
});
