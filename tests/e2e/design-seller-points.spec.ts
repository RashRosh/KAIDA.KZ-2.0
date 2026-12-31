import { expect, test, type Page } from '@playwright/test';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '../../src/modules/offers/drafts/offer-draft.contract';
import type { PointDetailsView } from '../../src/modules/locations/details/point-details.contract';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';

// E2 (docs/slices/design-seller-points/SLICE_CONTRACT.md): S17 «Мои точки» and S22 «Товары точки»
// in the new seller cabinet design (E1 tokens/components, mobile RU, 360 px and 320 px + 200%).

const id = (n: number) => `e2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const point1 = {
  id: id(101),
  name: 'Павильон 12 · Зелёный базар',
  addressText: 'ул. Жибек Жолы, 53, вход со стороны Пушкина',
  type: 'market' as const,
  geo: { latitude: 43.2641, longitude: 76.9532 },
};

const point2 = {
  id: id(102),
  name: 'Магазин у дома на Розыбакиева',
  addressText: 'ул. Розыбакиева, 128, цокольный этаж',
  type: 'shop' as const,
  geo: null,
};

const sampleDetails: PointDetailsView[] = [
  {
    locationId: point1.id,
    contacts: {
      phone: { e164: '+77011234567', verified: true },
      whatsapp: { e164: '+77011234567', verified: true },
      telegram: null,
      telegramLinked: false,
    },
    openingHours: unsetOpeningHours(),
    openingHoursNeedsReview: false,
  },
  {
    locationId: point2.id,
    contacts: {
      phone: { e164: '+77029876543', verified: false },
      whatsapp: null,
      telegram: null,
      telegramLinked: false,
    },
    openingHours: unsetOpeningHours(),
    openingHoursNeedsReview: true,
  },
];

const sampleOffers: SellerOfferView[] = [
  {
    id: id(1),
    product: { id: null, name: 'Помидоры розовые тепличные' },
    cardId: id(501),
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
    product: { id: null, name: 'Огурцы хрустящие короткоплодные' },
    cardId: id(502),
    revision: 1,
    priceOwn: false,
    pack: null,
    packLabel: '1 кг',
    wholesale: null,
    location: { id: point1.id, name: point1.name, addressText: point1.addressText },
    price: { amount: '980', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
    sellerComment: null,
    status: 'active',
    lastConfirmedAt: ago(5),
    updatedAt: ago(5),
    buyerVisible: true,
    actuality: { days: 0, stage: 'fresh', due: false },
    removal: null,
    photos: [],
  } as SellerOfferView,
];

const sampleDrafts: OfferDraftView[] = [
  {
    id: id(701),
    payload: {
      title: 'Яблоки Апорт отборные',
      productId: null,
      price: '',
      unit: { code: 'kg' },
      pack: null,
      sellerComment: '',
      photoIds: [],
      points: [{ locationId: point1.id, ownPrice: null }],
    },
    createdAt: ago(1),
    updatedAt: ago(1),
  },
];

async function assertNoClipping(page: Page) {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    const roots = [document.querySelector('header.bar'), document.querySelector('main')].filter(Boolean) as Element[];
    for (const root of roots) {
      for (const el of root.querySelectorAll('h1, h2, h3, p, button, a, span, div')) {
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
  test.skip(info.project.name !== 'mobile', 'E2 UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('S17 «Мои точки»: renders styled cards, badges, actions, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await page.route('**/api/seller/me?*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point1, point2] } } }),
  );
  await page.route('**/api/seller/points/details', (route) =>
    route.fulfill({ json: { points: sampleDetails, telegramSuggestion: null } }),
  );
  await page.route('**/api/seller/offers', (route) =>
    route.fulfill({ json: { offers: sampleOffers } }),
  );
  await page.route('**/api/seller/drafts', (route) =>
    route.fulfill({ json: { drafts: sampleDrafts } }),
  );

  await page.goto('/seller/points');
  await expect(page.getByRole('heading', { name: 'Мои точки' }).or(page.locator('.bar-t', { hasText: 'Мои точки' }))).toBeVisible();
  await expect(page.getByTestId(`trading-point-${point1.id}`)).toBeVisible();
  await expect(page.getByTestId(`trading-point-${point2.id}`)).toBeVisible();

  await expect(page.getByTestId(`point-products-${point1.id}`)).toContainText('Товары точки · 3');
  await expect(page.getByTestId(`point-products-${point1.id}`)).toHaveAttribute('href', `/seller/points/${point1.id}/products?from=points`);
  await expect(page.getByTestId(`point-products-${point2.id}`)).toContainText('Товары точки · 0');
  await expect(page.getByText('ждёт подтверждения')).toBeVisible();
  await expect(page.getByText('Проверьте режим работы')).toBeVisible();

  // Touch targets >= 44 px and add button >= 52 px
  const actHeight = await page.getByTestId(`point-products-${point1.id}`).evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(actHeight)).toBeGreaterThanOrEqual(44);
  const addPointHeight = await page.getByRole('button', { name: 'Добавить торговую точку' }).evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(addPointHeight)).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e2-points-list-360');

  // Clicking «Добавить товары» opens AddProductsSheet
  await page.getByTestId(`add-products-${point1.id}`).click();
  await expect(page.getByTestId('add-products-sheet')).toBeVisible();
  await page.getByRole('button', { name: 'Позже' }).click();
  await expect(page.getByTestId('add-products-sheet')).toBeHidden();

  // 320 px + 200% font size stress check (§18.4)
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e2-points-list-320-200pct');
});

test('S17 «Мои точки» (пусто): renders new vector pin illustration and 52 px add button', async ({ page }, info) => {
  await page.route('**/api/seller/me?*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [] } } }),
  );
  await page.route('**/api/seller/points/details', (route) =>
    route.fulfill({ json: { points: [], telegramSuggestion: null } }),
  );
  await page.route('**/api/seller/offers', (route) => route.fulfill({ json: { offers: [] } }));
  await page.route('**/api/seller/drafts', (route) => route.fulfill({ json: { drafts: [] } }));

  await page.goto('/seller/points');
  await expect(page.locator('.ill')).toHaveCount(0);
  await expect(page.locator('main svg').first()).toBeVisible();
  const addBtn = page.getByRole('button', { name: 'Добавить торговую точку' });
  await expect(addBtn).toBeVisible();
  const h = await addBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(h).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e2-points-empty-360');
});

test('S22 «Товары точки»: renders summary, 52 px CTA, cards & drafts, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await page.route(`**/api/seller/points/${point1.id}/products*`, (route) =>
    route.fulfill({
      json: {
        point: { id: point1.id, name: point1.name, addressText: point1.addressText },
        offers: sampleOffers,
        drafts: sampleDrafts,
        total: 3,
      },
    }),
  );

  await page.goto(`/seller/points/${point1.id}/products`);
  await expect(page.getByTestId('point-products')).toBeVisible();
  await expect(page.getByText(point1.addressText)).toBeVisible();
  await expect(page.getByTestId(`seller-card-${id(501)}`)).toBeVisible();
  await expect(page.getByTestId(`seller-draft-${id(701)}`)).toBeVisible();

  const ctaHeight = await page.getByTestId('point-products-add').evaluate((el) => el.getBoundingClientRect().height);
  expect(ctaHeight).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e2-point-products-360');

  // 320 px + 200% stress check (§18.4)
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e2-point-products-320-200pct');
});

test('S22 «Товары точки» (пусто и не найдена): renders styled empty box and missing notice', async ({ page }, info) => {
  await page.route(`**/api/seller/points/${point2.id}/products*`, (route) =>
    route.fulfill({
      json: {
        point: { id: point2.id, name: point2.name, addressText: point2.addressText },
        offers: [],
        drafts: [],
        total: 0,
      },
    }),
  );

  await page.goto(`/seller/points/${point2.id}/products`);
  await expect(page.getByTestId('point-products-empty')).toBeVisible();
  await assertNoClipping(page);
  await capture(page, info, 'e2-point-products-empty-360');

  // Missing point (404)
  const missingId = id(999);
  await page.route(`**/api/seller/points/${missingId}/products*`, (route) =>
    route.fulfill({ status: 404, json: {} }),
  );
  await page.goto(`/seller/points/${missingId}/products`);
  await expect(page.getByTestId('point-products-missing')).toBeVisible();
  await assertNoClipping(page);
});
