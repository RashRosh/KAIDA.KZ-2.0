import { expect, test, type Page } from '@playwright/test';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import type { SellerChangeSetView } from '../../src/modules/seller-input/contracts/seller-change-set.contract';

// E6 (docs/slices/design-seller-preview-confirm/SLICE_CONTRACT.md): CardScreen (single, multi, removed)
// and SellerConfirmChange (/seller/change-sets/[id]) in the new seller cabinet design (mobile RU, 360 px & 320 px + 200%).

const id = (n: number) => `e6000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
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

const singleCardId = id(501);
const multiCardId = id(502);
const removedCardId = id(503);
const changeSetId = id(801);

const sampleOffers: SellerOfferView[] = [
  {
    id: id(1),
    product: { id: null, name: 'Помидоры розовые тепличные' },
    cardId: singleCardId,
    revision: 1,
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
    product: { id: null, name: 'Яблоки Апорт отборные' },
    cardId: multiCardId,
    revision: 2,
    priceOwn: false,
    pack: null,
    packLabel: null,
    wholesale: null,
    location: { id: point1.id, name: point1.name, addressText: point1.addressText },
    price: { amount: '1200', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
    sellerComment: 'Горные, сладкие',
    status: 'active',
    lastConfirmedAt: ago(4),
    updatedAt: ago(4),
    buyerVisible: true,
    actuality: { days: 0, stage: 'fresh', due: false },
    removal: null,
    photos: [],
  } as SellerOfferView,
  {
    id: id(3),
    product: { id: null, name: 'Яблоки Апорт отборные' },
    cardId: multiCardId,
    revision: 2,
    priceOwn: true,
    pack: null,
    packLabel: null,
    wholesale: null,
    location: { id: point2.id, name: point2.name, addressText: point2.addressText },
    price: { amount: '1350', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
    sellerComment: 'Горные, сладкие',
    status: 'inactive',
    lastConfirmedAt: ago(4),
    updatedAt: ago(4),
    buyerVisible: false,
    actuality: { days: 0, stage: 'fresh', due: false },
    removal: null,
    photos: [],
  } as SellerOfferView,
  {
    id: id(4),
    product: { id: null, name: 'Мёд цветочный алтайский' },
    cardId: removedCardId,
    revision: 1,
    priceOwn: false,
    pack: null,
    packLabel: '1 л',
    wholesale: null,
    location: { id: point1.id, name: point1.name, addressText: point1.addressText },
    price: { amount: '3500', currency: 'KZT', unit: 'шт.', unitChoice: { code: 'piece' } },
    sellerComment: null,
    status: 'inactive',
    lastConfirmedAt: ago(24),
    updatedAt: ago(24),
    buyerVisible: false,
    actuality: { days: 1, stage: 'fresh', due: false },
    removal: { reason: 'photo_mismatch', comment: 'Уточните цену за литр', removedAt: ago(3) },
    photos: [],
  } as SellerOfferView,
];

const sampleChangeSet: SellerChangeSetView = {
  id: changeSetId,
  status: 'proposed',
  createdAt: ago(0),
  confirmedAt: null,
  items: [
    {
      id: id(811),
      action: 'update_offer',
      cardId: multiCardId,
      offerId: id(2),
      priceOwn: false,
      previousPriceAmount: '1200',
      product: { id: null, name: 'Яблоки Апорт отборные' },
      location: { id: point1.id, name: point1.name, addressText: point1.addressText },
      price: { amount: '1250', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
      packLabel: null,
      wholesale: { amount: '1050', currency: 'KZT', unit: 'кг', batch: 'от 2 ящиков (≈ 20 кг)' },
      previousWholesale: null,
      sellerComment: 'Горные, сладкие',
      photos: [],
      resultOffer: null,
    },
    {
      id: id(812),
      action: 'update_offer',
      cardId: multiCardId,
      offerId: id(3),
      priceOwn: true,
      previousPriceAmount: '1350',
      product: { id: null, name: 'Яблоки Апорт отборные' },
      location: { id: point2.id, name: point2.name, addressText: point2.addressText },
      price: { amount: '1350', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
      packLabel: null,
      wholesale: { amount: '1050', currency: 'KZT', unit: 'кг', batch: 'от 2 ящиков (≈ 20 кг)' },
      previousWholesale: null,
      sellerComment: 'Горные, сладкие',
      photos: [],
      resultOffer: null,
    },
  ],
} as unknown as SellerChangeSetView;

async function mockSeller(page: Page) {
  await page.route('**/api/seller/me?*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point1, point2] } } }),
  );
  await page.route('**/api/seller/offers?*', (route) => route.fulfill({ json: { offers: sampleOffers } }));
  await page.route('**/api/seller/drafts', (route) => route.fulfill({ json: { drafts: [] } }));
  await page.route('**/api/seller/feedback-summary', (route) =>
    route.fulfill({
      json: { summary: { periodDays: 7, generatedAt: ago(0), trackingActive: false, points: [] } },
    }),
  );
  await page.route(`**/api/seller/change-sets/${changeSetId}*`, (route) =>
    route.fulfill({ json: { changeSet: sampleChangeSet } }),
  );
  await page.route('**/api/seller/card-preview*', (route) =>
    route.fulfill({
      json: {
        previews: [
          {
            locationId: point1.id,
            offer: {
              id: 'preview:1',
              product: { id: null, name: 'Яблоки Апорт отборные' },
              price: { amount: '1200.00', currency: 'KZT', unit: 'кг' },
              pack: null,
              wholesale: null,
              location: { id: point1.id, name: point1.name, addressText: point1.addressText, geo: point1.geo },
              seller: { id: id(900), displayName: 'Айгерим К.' },
              actuality: { label: 'Сегодня', stage: 'fresh' },
              photos: [],
              sellerComment: 'Горные, сладкие',
              contacts: null,
              schedule: null,
            },
          },
          {
            locationId: point2.id,
            offer: {
              id: 'preview:2',
              product: { id: null, name: 'Яблоки Апорт отборные' },
              price: { amount: '1350.00', currency: 'KZT', unit: 'кг' },
              pack: null,
              wholesale: null,
              location: { id: point2.id, name: point2.name, addressText: point2.addressText, geo: null },
              seller: { id: id(900), displayName: 'Айгерим К.' },
              actuality: { label: 'Сегодня', stage: 'fresh' },
              photos: [],
              sellerComment: 'Горные, сладкие',
              contacts: null,
              schedule: null,
            },
          },
        ],
      },
    }),
  );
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
  test.skip(info.project.name !== 'mobile', 'E6 UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('E6 CardScreen (single, multi, removed): renders E6 surfaces, actions >= 44 px, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSeller(page);

  // Single point active card
  await page.goto(`/seller?card=${singleCardId}`);
  await expect(page.getByTestId('preview-action')).toBeVisible();
  const previewRowH = await page.getByTestId('preview-action').evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(previewRowH)).toBeGreaterThanOrEqual(44);
  await assertNoClipping(page);
  await capture(page, info, 'e6-card-single-360');

  // Multi-point card
  await page.goto(`/seller?card=${multiCardId}`);
  await expect(page.getByText(point1.name)).toBeVisible();
  await expect(page.getByText(point2.name)).toBeVisible();
  await assertNoClipping(page);
  await capture(page, info, 'e6-card-multi-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e6-card-multi-320-200pct');

  // Removed card
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/seller?card=${removedCardId}`);
  await expect(page.getByText('Уточните цену за литр')).toBeVisible();
  await assertNoClipping(page);
  await capture(page, info, 'e6-card-removed-360');
});

test('E6 CardPreviewScreen (multi-point picker): renders status, point cards >= 44 px, 52 px CTA, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSeller(page);
  await page.goto(`/seller?edit=${multiCardId}`);
  await page.getByRole('button', { name: 'Как увидят покупатели' }).click();

  await expect(page.getByTestId('preview-status')).toBeVisible();
  const pointCards = page.getByTestId('preview-point');
  await expect(pointCards).toHaveCount(2);
  const pointH = await pointCards.first().evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(pointH)).toBeGreaterThanOrEqual(44);

  const publishBtn = page.getByTestId('preview-publish');
  await expect(publishBtn).toBeVisible();
  const publishH = await publishBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(publishH)).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e6-preview-picker-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e6-preview-picker-320-200pct');
});

test('E6 SellerConfirmChange (/seller/change-sets/[id]): renders E6 confirm card, responsibility note, 52 px CTA, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSeller(page);
  await page.goto(`/seller/change-sets/${changeSetId}?reopen=edit=${multiCardId}`);

  await expect(page.locator('.kv').filter({ hasText: 'Оптовая цена' })).toBeVisible();
  const confirmBtn = page.getByRole('button', { name: /Опубликовать/ });
  await expect(confirmBtn).toBeVisible();
  const confirmH = await confirmBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(confirmH)).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e6-confirm-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e6-confirm-320-200pct');
});
