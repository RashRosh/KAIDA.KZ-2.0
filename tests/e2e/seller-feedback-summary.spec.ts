import { expect, test, type Page } from '@playwright/test';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import type { SellerFeedbackSummary } from '../../src/modules/seller-feedback/contracts/seller-feedback-summary.contract';

// P2-18 (docs/slices/seller-feedback-summary): «Интерес покупателей · 7 дней» on S01 «Моя витрина».
// Covers single point, multi-point switching, active zeros vs inactive tracking, empty seller (no points),
// independent error/retry without breaking cards, and §18.4 layout checks at 360 px and 320 px + 200%.

const id = (n: number) => `f2180000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const p1 = { id: id(101), name: 'Павильон 12', addressText: 'ул. Рыскулова, 58', type: 'market', geo: null };
const p2 = { id: id(102), name: 'Лоток 4', addressText: 'ул. Розыбакиева, 12', type: 'shop', geo: null };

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
    location: { id: p1.id, name: p1.name, addressText: p1.addressText },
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
];

async function mockShowcase(
  page: Page,
  options: {
    locations?: Array<typeof p1>;
    offers?: SellerOfferView[];
    summary?: SellerFeedbackSummary | 'error';
  },
) {
  const locations = options.locations ?? [p1];
  await page.route('**/api/seller/me?*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations } } }),
  );
  await page.route('**/api/seller/offers?*', (route) =>
    route.fulfill({ json: { offers: options.offers ?? sampleOffers } }),
  );
  await page.route('**/api/seller/drafts', (route) => route.fulfill({ json: { drafts: [] } }));
  if (options.summary === 'error') {
    await page.route('**/api/seller/feedback-summary', (route) => route.fulfill({ status: 503, json: {} }));
  } else if (options.summary) {
    await page.route('**/api/seller/feedback-summary', (route) =>
      route.fulfill({ json: { summary: options.summary } }),
    );
  }
}

async function assertNoClipping(page: Page) {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    const block = document.querySelector('[data-testid="seller-feedback-summary"]');
    if (block) {
      for (const el of block.querySelectorAll('h2, p, button, a, li, span, select')) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0) continue;
        if (rect.right > window.innerWidth + 1) {
          problems.push(`right edge overflow on ${el.tagName}: ${rect.right} > ${window.innerWidth}`);
        }
        if (el.tagName !== 'SELECT' && el.scrollWidth > el.clientWidth + 1) {
          problems.push(`clipped text on ${el.tagName} ("${el.textContent?.slice(0, 30)}"): ${el.scrollWidth} > ${el.clientWidth}`);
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
  test.skip(info.project.name !== 'mobile', 'P2-18 UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('shows 7-day interest summary for a single point and passes 360 px + 320 px 200% layout checks', async ({ page }, info) => {
  await mockShowcase(page, {
    locations: [p1],
    summary: {
      periodDays: 7,
      generatedAt: '2026-12-01T10:15:00.000Z',
      trackingActive: true,
      points: [
        {
          locationId: p1.id,
          locationName: p1.name,
          routes: 12,
          contacts: { total: 5, phone: 3, whatsapp: 2, telegram: 0 },
          matched: 4,
          problems: 1,
        },
      ],
    },
  });

  await page.goto('/seller');
  // Marketplace UI v5: Products view omits repeated KPIs; 7-day interest summary lives in «Обзор» (?view=overview).
  await expect(page.getByTestId('seller-feedback-summary')).toHaveCount(0);
  await page.getByTestId('seller-view-overview').click();
  const block = page.getByTestId('seller-feedback-summary');
  await expect(block.getByRole('heading', { level: 2, name: 'Интерес покупателей · 7 дней' })).toBeVisible();
  await expect(block.getByText(p1.name)).toBeVisible();
  await expect(block.getByRole('link', { name: 'Товары точки' })).toHaveAttribute('href', `/seller/points/${p1.id}/products?from=showcase`);
  await expect(block.getByTestId('feedback-metric-routes')).toContainText('12');
  await expect(block.getByTestId('feedback-metric-contacts')).toContainText('5');
  await expect(block.getByTestId('feedback-metric-contacts')).toContainText('Телефон 3 · WhatsApp 2');
  await expect(block.getByTestId('feedback-metric-matched')).toContainText('4');
  await expect(block.getByTestId('feedback-metric-problems')).toContainText('1');
  await expect(block.getByText('Нажатия и отметки покупателей в ASTAP, не подтверждённые покупки.')).toBeVisible();

  await assertNoClipping(page);
  await capture(page, info, 'p2-18-single-point-360');

  // 320 px + 200% font size stress check (§18.4)
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'p2-18-single-point-320-200pct');
});

test('switches between multiple trading points without mixing their numbers', async ({ page }, info) => {
  await mockShowcase(page, {
    locations: [p1, p2],
    summary: {
      periodDays: 7,
      generatedAt: '2026-12-01T10:15:00.000Z',
      trackingActive: true,
      points: [
        {
          locationId: p1.id,
          locationName: p1.name,
          routes: 9,
          contacts: { total: 4, phone: 2, whatsapp: 1, telegram: 1 },
          matched: 3,
          problems: 0,
        },
        {
          locationId: p2.id,
          locationName: p2.name,
          routes: 0,
          contacts: { total: 0, phone: 0, whatsapp: 0, telegram: 0 },
          matched: 0,
          problems: 0,
        },
      ],
    },
  });

  await page.goto('/seller?view=overview');
  const block = page.getByTestId('seller-feedback-summary');
  const pointSelect = block.getByRole('combobox', { name: 'Торговые точки' });
  await expect(pointSelect).toHaveValue(p1.id);
  await expect(block.getByTestId('feedback-metric-routes')).toContainText('9');
  await expect(block.getByTestId('feedback-metric-contacts')).toContainText('Телефон 2 · WhatsApp 1 · Telegram 1');
  await assertNoClipping(page);
  await capture(page, info, 'p2-18-multi-point-active-360');

  // Switch to point 2 (all zeros)
  await pointSelect.selectOption(p2.id);
  await expect(pointSelect).toHaveValue(p2.id);
  await expect(block.getByTestId('feedback-metric-routes')).toContainText('0');
  await expect(block.getByTestId('feedback-empty-point')).toContainText('За последние 7 дней обращений по этой точке пока не было.');
  await expect(block.getByRole('link', { name: 'Товары точки' })).toHaveAttribute('href', `/seller/points/${p2.id}/products?from=showcase`);
  await assertNoClipping(page);
  await capture(page, info, 'p2-18-zero-point-360');
});

test('distinguishes inactive tracking from zero events', async ({ page }, info) => {
  await mockShowcase(page, {
    locations: [p1],
    summary: {
      periodDays: 7,
      generatedAt: '2026-12-01T10:15:00.000Z',
      trackingActive: false,
      points: [
        {
          locationId: p1.id,
          locationName: p1.name,
          routes: 0,
          contacts: { total: 0, phone: 0, whatsapp: 0, telegram: 0 },
          matched: 0,
          problems: 0,
        },
      ],
    },
  });

  await page.goto('/seller?view=overview');
  const block = page.getByTestId('seller-feedback-summary');
  await expect(block.getByTestId('feedback-zero-summary')).toContainText('За 7 дней обращений пока нет');
  await block.getByTestId('feedback-zero-summary').click();
  await expect(block.getByTestId('feedback-tracking-inactive')).toContainText('Учёт реальных нажатий пока не включён в этой среде.');
  await expect(block.getByTestId('feedback-metric-routes')).toHaveCount(0);
  await assertNoClipping(page);
  await capture(page, info, 'p2-18-inactive-360');
});

test('hides summary block when seller has no trading points', async ({ page }) => {
  await mockShowcase(page, { locations: [], offers: [], summary: { periodDays: 7, generatedAt: '2026-12-01T10:15:00.000Z', trackingActive: true, points: [] } });
  await page.goto('/seller');
  await expect(page.getByRole('heading', { level: 2, name: 'Покажите товары покупателям рядом' })).toBeVisible();
  await expect(page.getByTestId('seller-feedback-summary')).toHaveCount(0);
});

test('shows local error with retry when summary fails without breaking showcase cards', async ({ page }) => {
  let failed = true;
  await mockShowcase(page, { locations: [p1] });
  await page.route('**/api/seller/feedback-summary', (route) => {
    if (failed) {
      failed = false;
      return route.fulfill({ status: 503, json: {} });
    }
    return route.fulfill({
      json: {
        summary: {
          periodDays: 7,
          generatedAt: '2026-12-01T10:15:00.000Z',
          trackingActive: true,
          points: [
            {
              locationId: p1.id,
              locationName: p1.name,
              routes: 3,
              contacts: { total: 1, phone: 1, whatsapp: 0, telegram: 0 },
              matched: 1,
              problems: 0,
            },
          ],
        },
      },
    });
  });

  await page.goto('/seller?view=overview');
  const block = page.getByTestId('seller-feedback-summary');
  await expect(block).toContainText('Не удалось загрузить сводку. Карточки не изменились.');
  await block.getByRole('button', { name: 'Повторить' }).click();
  await expect(block.getByTestId('feedback-metric-routes')).toContainText('3');
  // Cards in «Товары» stay intact regardless of summary error/retry.
  await page.getByTestId('seller-view-products').click();
  await expect(page.getByText('Помидоры розовые тепличные')).toBeVisible();
});
