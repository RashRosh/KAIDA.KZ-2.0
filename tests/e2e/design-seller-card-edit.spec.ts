import { expect, test, type Page } from '@playwright/test';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '../../src/modules/offers/drafts/offer-draft.contract';

// E5 (docs/slices/design-seller-card-edit/SLICE_CONTRACT.md): ?edit=<cardId>, ?point=<offerId>,
// and «Цены по точкам» (prices + pricePoint) in the new seller cabinet design (mobile RU, 360 px & 320 px + 200%).

const id = (n: number) => `e5000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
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

const point3 = {
  id: id(103),
  name: 'Лоток у метро Алатау',
  addressText: 'пр. Абая, 109',
  type: 'pavilion' as const,
  geo: null,
};

const cardId = id(501);

const sampleOffers: SellerOfferView[] = [
  {
    id: id(1),
    product: { id: null, name: 'Помидоры розовые тепличные' },
    cardId,
    revision: 2,
    priceOwn: false,
    pack: null,
    packLabel: null,
    wholesale: null,
    location: { id: point1.id, name: point1.name, addressText: point1.addressText },
    price: { amount: '1450', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
    sellerComment: 'Свежие, утренний привоз',
    status: 'active',
    lastConfirmedAt: ago(2),
    updatedAt: ago(2),
    buyerVisible: true,
    actuality: { days: 0, stage: 'fresh', due: false },
    removal: null,
    photos: [],
  } as SellerOfferView,
  {
    id: id(2),
    product: { id: null, name: 'Помидоры розовые тепличные' },
    cardId,
    revision: 2,
    priceOwn: true,
    pack: null,
    packLabel: null,
    wholesale: null,
    location: { id: point2.id, name: point2.name, addressText: point2.addressText },
    price: { amount: '1600', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
    sellerComment: 'Свежие, утренний привоз',
    status: 'active',
    lastConfirmedAt: ago(2),
    updatedAt: ago(2),
    buyerVisible: true,
    actuality: { days: 0, stage: 'fresh', due: false },
    removal: null,
    photos: [],
  } as SellerOfferView,
];

const sampleDraft: OfferDraftView = {
  id: id(701),
  payload: {
    title: 'Яблоки Апорт отборные',
    productId: null,
    price: '1200',
    unit: { code: 'kg' },
    pack: null,
    sellerComment: 'Сладкие, горные',
    photoIds: [],
    points: [
      { locationId: point1.id, ownPrice: null },
      { locationId: point2.id, ownPrice: '1350' },
    ],
  },
  createdAt: ago(2),
  updatedAt: ago(1),
};

async function mockSeller(page: Page) {
  await page.route('**/api/seller/me?*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point1, point2, point3] } } }),
  );
  await page.route('**/api/seller/offers?*', (route) => route.fulfill({ json: { offers: sampleOffers } }));
  await page.route('**/api/seller/drafts', (route) => route.fulfill({ json: { drafts: [sampleDraft] } }));
  await page.route('**/api/seller/feedback-summary', (route) =>
    route.fulfill({
      json: { summary: { periodDays: 7, generatedAt: ago(0), trackingActive: false, points: [] } },
    }),
  );
  await page.route('**/api/catalog/suggestions*', (route) => route.fulfill({ json: { suggestions: [] } }));
}

async function assertNoClipping(page: Page) {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    const roots = [document.querySelector('header.bar'), document.querySelector('main'), document.querySelector('.foot')].filter(Boolean) as Element[];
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
  });
  expect(issues).toEqual([]);
}

async function capture(page: Page, info: { outputPath: (name: string) => string }, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({
    content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>main.body{overflow:visible!important;flex:none}',
  });
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: 'disabled' });
}

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'E5 UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('E5 ?edit=<cardId>: renders styled points card, own-price badge, add-to-points, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSeller(page);
  await page.goto(`/seller?edit=${cardId}`);

  await expect(page.getByText(point1.name)).toBeVisible();
  await expect(page.getByText(point2.name)).toBeVisible();
  await expect(page.getByText(point3.name)).toBeVisible();
  await expect(page.getByText('не меняется')).toBeVisible();

  const submitBtn = page.getByRole('button', { name: 'Проверить и сохранить' });
  await expect(submitBtn).toBeVisible();
  const h = await submitBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(h)).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e5-edit-card-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e5-edit-card-320-200pct');
});

test('E5 ?point=<offerId>: renders styled point notice, adaptive price grid, reset button >= 44 px, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSeller(page);
  await page.goto(`/seller?point=${id(2)}`);

  await expect(page.getByText('Своя цена')).toBeVisible();
  const resetBtn = page.getByRole('button', { name: /Вернуть общую цену/ });
  await expect(resetBtn).toBeVisible();
  const resetH = await resetBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(resetH)).toBeGreaterThanOrEqual(44);

  await assertNoClipping(page);
  await capture(page, info, 'e5-edit-point-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e5-edit-point-320-200pct');
});

test('E5 «Цены по точкам» (prices & pricePoint): renders summary, point cards, own price badge, and 52 px footer CTA', async ({ page }, info) => {
  await mockSeller(page);
  await page.goto(`/seller?draft=${sampleDraft.id}`);
  await page.getByRole('button', { name: /Цены по точкам/ }).click();

  await expect(page.getByText('Общие для всех точек')).toBeVisible();
  await expect(page.getByText('Своё')).toBeVisible();
  const doneBtn = page.getByRole('button', { name: 'Готово' });
  const doneH = await doneBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(doneH)).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e5-prices-list-360');

  // Open single point price screen
  await page.getByRole('button', { name: new RegExp(point2.name) }).click();
  await expect(page.getByText('Своё значение')).toBeVisible();
  const revertBtn = page.getByRole('button', { name: /Вернуть общее значение/ });
  await expect(revertBtn).toBeVisible();
  const revertH = await revertBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(revertH)).toBeGreaterThanOrEqual(44);

  await assertNoClipping(page);
  await capture(page, info, 'e5-price-point-360');
});
