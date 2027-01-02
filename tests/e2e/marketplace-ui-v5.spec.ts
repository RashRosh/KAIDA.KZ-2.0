import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { templateOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import type { SearchOffer } from '../../src/modules/search/contracts/search.contract';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import type { SellerView } from '../../src/modules/sellers/contracts/seller.contract';

const NOW = new Date('2027-01-02T12:00:00.000Z');
const id = (n: number) => `b5000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function buildBuyerOffers(): SearchOffer[] {
  const agoMin = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
  return [
    {
      // 23h59m — passes «Подтв. 24 ч», fresh («В наличии»)
      id: id(1),
      product: { id: id(101), name: 'Помидоры розовые тепличные отборные крупноплодные Алматы 2027', nameLocale: 'ru' },
      seller: { id: id(201), displayName: 'Фермерский ряд Айгерим' },
      location: {
        id: id(301),
        name: 'Павильон 12 · Зелёный базар',
        addressText: 'ул. Жибек Жолы, 53',
        openingHours: templateOpeningHours(),
        contacts: { phoneE164: '+77001112233', whatsappPhoneE164: '+77001112233', telegramUsername: 'astap_shop' },
      },
      price: { amount: '1450', currency: 'KZT', unit: 'кг' },
      sellerComment: 'Свежий утренний завоз',
      routeAvailable: true,
      coverPhotoId: id(401),
      actuality: { days: 0, ageing: false },
      lastConfirmedAt: agoMin(23 * 60 + 59),
      distanceMeters: 850,
    },
    {
      // 24h00m — excluded from «Подтв. 24 ч», still <48h («В наличии»)
      id: id(2),
      product: { id: id(102), name: 'Помидоры «Бычье сердце» ящик 5 кг сорт Малиновый гигант премиум', nameLocale: 'ru' },
      seller: { id: id(202), displayName: 'Магазин Свежий ряд' },
      location: {
        id: id(302),
        name: 'Бутик 7 · Рынок Тастак',
        addressText: 'ул. Толе би, 266',
        openingHours: templateOpeningHours(),
        contacts: { phoneE164: '+77002223344' },
      },
      price: { amount: '124500', currency: 'KZT', unit: 'ящик' },
      sellerComment: null,
      routeAvailable: true,
      coverPhotoId: id(402),
      actuality: { days: 1, ageing: false },
      lastConfirmedAt: agoMin(24 * 60),
      distanceMeters: 2400,
    },
    {
      // 48h — stale («Уточнить наличие»), excluded from «Подтв. 24 ч», 0 photos
      id: id(3),
      product: { id: id(103), name: 'Помидоры черри фермерские', nameLocale: 'ru' },
      seller: { id: id(203), displayName: 'Дом. точка Алмагуль' },
      location: {
        id: id(303),
        name: 'Орбита-2, 14',
        addressText: 'мкр. Орбита-2, 14',
        openingHours: templateOpeningHours(),
      },
      price: { amount: '1190', currency: 'KZT', unit: 'упак.' },
      pack: '250 г',
      sellerComment: null,
      routeAvailable: true,
      actuality: { days: 2, ageing: true },
      lastConfirmedAt: agoMin(48 * 60),
      distanceMeters: 5100,
    },
    {
      // 30m — passes «Подтв. 24 ч», fresh
      id: id(4),
      product: { id: id(104), name: 'Помидоры грунтовые алматинские', nameLocale: 'ru' },
      seller: { id: id(204), displayName: 'Серик Т.' },
      location: {
        id: id(304),
        name: 'Ряд 7 · Рынок Жетысу',
        addressText: 'ул. Тастак, 21',
        openingHours: templateOpeningHours(),
      },
      price: { amount: '890', currency: 'KZT', unit: 'кг' },
      sellerComment: null,
      routeAvailable: true,
      coverPhotoId: id(404),
      actuality: { days: 0, ageing: false },
      lastConfirmedAt: agoMin(30),
      distanceMeters: 3400,
    },
    {
      // 2h — bottom row left card to test scroll & bottom-nav upward flip
      id: id(5),
      product: { id: id(105), name: 'Помидоры сливовидные для засолки', nameLocale: 'ru' },
      seller: { id: id(205), displayName: 'Сад Алатау' },
      location: {
        id: id(305),
        name: 'Павильон 3',
        addressText: 'ул. Саина, 12',
        openingHours: templateOpeningHours(),
      },
      price: { amount: '780', currency: 'KZT', unit: 'кг' },
      sellerComment: null,
      routeAvailable: true,
      actuality: { days: 0, ageing: false },
      lastConfirmedAt: agoMin(120),
      distanceMeters: 4200,
    },
    {
      // 15m — bottom row right card to test scroll & bottom-nav upward flip
      id: id(6),
      product: { id: id(106), name: 'Помидоры жёлтые медовые', nameLocale: 'ru' },
      seller: { id: id(206), displayName: 'Овощная лавка' },
      location: {
        id: id(306),
        name: 'Павильон 9',
        addressText: 'пр. Абая, 150',
        openingHours: templateOpeningHours(),
      },
      price: { amount: '1650', currency: 'KZT', unit: 'кг' },
      sellerComment: null,
      routeAvailable: true,
      actuality: { days: 0, ageing: false },
      lastConfirmedAt: agoMin(15),
      distanceMeters: 1900,
    },
  ];
}

async function mockBuyerSearchApi(page: Page, offers: SearchOffer[]) {
  const saved = new Set<string>([offers[0]?.id ?? '']);
  await page.route('**/api/search?*', (route) =>
    route.fulfill({
      json: {
        query: 'помидоры',
        resolvedProduct: null,
        distanceBasis: 'straight',
        offers,
      },
    }),
  );
  await page.route('**/api/search', (route) =>
    route.fulfill({
      json: {
        query: 'помидоры',
        resolvedProduct: null,
        distanceBasis: 'straight',
        offers: [...offers].sort((a, b) => (a.distanceMeters ?? 9e9) - (b.distanceMeters ?? 9e9)),
      },
    }),
  );
  await page.route('**/api/favourites?*', (route) =>
    route.fulfill({
      json: {
        userId: id(900),
        count: saved.size,
        favourites: offers
          .filter((o) => saved.has(o.id))
          .map((offer, idx) => ({
            id: id(950 + idx),
            offerId: offer.id,
            locationId: offer.location.id,
            savedAt: NOW.toISOString(),
            state: 'available',
            offer,
          })),
      },
    }),
  );
  await page.route('**/api/favourites', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { offerId: string; locationId: string };
      saved.add(body.offerId);
      return route.fulfill({ status: 200, json: { id: id(960), offerId: body.offerId, locationId: body.locationId } });
    }
    return route.continue();
  });
  await page.route('**/api/favourites/*', (route) => {
    if (route.request().method() === 'DELETE') {
      saved.clear();
      return route.fulfill({ status: 204, body: '' });
    }
    return route.continue();
  });
  const svg = await readFile('tests/fixtures/design-search/tomatoes.svg', 'utf8');
  await page.route('**/media/photos/*/thumb', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: svg }),
  );
}

async function expectZeroHorizontalOverflow(page: Page, label: string) {
  const delta = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(delta, `overflow at ${label}`).toBeLessThanOrEqual(1);
}

test.describe('ASTAP Marketplace UI v5 — Buyer Responsive, 4/3/2 Grid, Filters & Card Menu', () => {
  test('renders 4/3/2 columns across 320/360/390/820/1024/1440 without stretching few results or overflowing', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Viewports are explicitly driven in this matrix test.');
    await page.clock.setFixedTime(NOW);
    const offers = buildBuyerOffers();
    await mockBuyerSearchApi(page, offers);

    const matrix = [
      { width: 320, height: 740, expectedCols: 2, desktopSidebar: false },
      { width: 360, height: 760, expectedCols: 2, desktopSidebar: false },
      { width: 390, height: 844, expectedCols: 2, desktopSidebar: false },
      { width: 820, height: 1024, expectedCols: 3, desktopSidebar: false },
      { width: 1024, height: 800, expectedCols: 3, desktopSidebar: true },
      { width: 1440, height: 900, expectedCols: 4, desktopSidebar: true },
    ] as const;

    for (const vp of matrix) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/?q=помидоры');
      await expect(page.getByRole('article')).toHaveCount(offers.length);
      await expectZeroHorizontalOverflow(page, `${vp.width}px`);

      // Verify exact column count from computed CSS grid tracks
      const cols = await page.locator('ul[aria-label="Предложения"]').evaluate((el) => {
        return getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length;
      });
      expect(cols, `grid columns at ${vp.width}px`).toBe(vp.expectedCols);

      // Verify navigation label «Профиль» (never «Ещё») and sidebar vs bottom nav placement
      const nav = page.getByRole('navigation', { name: 'Основная навигация' });
      await expect(nav.getByRole('link')).toHaveText(['Поиск', 'Рядом', 'Сохранённое', 'Профиль']);

      const navBox = (await nav.boundingBox())!;
      if (vp.desktopSidebar) {
        expect(navBox.x).toBeLessThan(80);
        expect(navBox.height).toBeGreaterThan(150);
        await expect(page.getByTestId('search-view-switcher')).toBeVisible();
      } else {
        expect(navBox.y + navBox.height).toBeGreaterThan(vp.height - 90);
        await expect(page.getByTestId('search-view-switcher')).toBeHidden();
      }

      if (vp.width === 320 || vp.width === 360 || vp.width === 1440) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: info.outputPath(`buyer-v5-${vp.width}.png`), animations: 'disabled' });
      }
    }

    // Fewer results (1 item) must NOT stretch across full width on 360px or 1440px
    await mockBuyerSearchApi(page, [offers[0]!]);
    for (const [width, cols] of [[360, 2], [1440, 4]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/?q=помидоры');
      await expect(page.getByRole('article')).toHaveCount(1);
      const ratio = await page.evaluate(() => {
        const grid = document.querySelector('ul[aria-label="Предложения"]')!;
        const card = grid.querySelector('article')!;
        return card.getBoundingClientRect().width / grid.getBoundingClientRect().width;
      });
      expect(ratio, `single-card ratio at ${width}px`).toBeLessThan(1 / cols + 0.05);
    }
  });

  test('360px & 320px card «...» menu opens inward in both columns, flips above bottom nav on scroll, stops propagation, and returns focus', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Mobile 2-col popup verification.');
    await page.clock.setFixedTime(NOW);
    const offers = buildBuyerOffers();
    await mockBuyerSearchApi(page, offers);

    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto('/?q=помидоры');
    await expect(page.getByRole('article')).toHaveCount(6);

    // 1) Left column card (index 0) -> opens inward right directly anchored to trigger row
    const leftTrigger = page.getByTestId('card-menu-trigger').nth(0);
    await leftTrigger.click();
    const leftMenu = page.getByTestId('card-action-menu');
    await expect(leftMenu).toBeVisible();
    await expect(leftMenu).toHaveAttribute('data-halign', 'left');
    await expect(leftMenu).toHaveAttribute('data-valign', 'down');
    const leftTriggerBox = (await leftTrigger.boundingBox())!;
    const leftMenuBox = (await leftMenu.boundingBox())!;
    expect(leftMenuBox.x).toBeGreaterThanOrEqual(0);
    expect(leftMenuBox.x + leftMenuBox.width).toBeLessThanOrEqual(360);
    expect(Math.abs(leftMenuBox.y - (leftTriggerBox.y + leftTriggerBox.height))).toBeLessThanOrEqual(24);

    // Menu items >= 44px, never renders «Не интересно»
    const menuItems = leftMenu.getByRole('menuitem');
    const itemCount = await menuItems.count();
    expect(itemCount).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < itemCount; i += 1) {
      const box = (await menuItems.nth(i).boundingBox())!;
      expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
    }
    await expect(leftMenu).not.toContainText('Не интересно');
    await page.screenshot({ path: info.outputPath('v5-menu-left-360.png'), animations: 'disabled' });

    // Escape closes menu and returns focus specifically to leftTrigger
    await page.keyboard.press('Escape');
    await expect(leftMenu).toHaveCount(0);
    await expect(leftTrigger).toBeFocused();

    // 2) Right column card (index 1) -> opens inward left
    const rightTrigger = page.getByTestId('card-menu-trigger').nth(1);
    await rightTrigger.click();
    const rightMenu = page.getByTestId('card-action-menu');
    await expect(rightMenu).toBeVisible();
    await expect(rightMenu).toHaveAttribute('data-halign', 'right');
    const rightMenuBox = (await rightMenu.boundingBox())!;
    expect(rightMenuBox.x).toBeGreaterThanOrEqual(0);
    expect(rightMenuBox.x + rightMenuBox.width).toBeLessThanOrEqual(360);
    await page.screenshot({ path: info.outputPath('v5-menu-right-360.png'), animations: 'disabled' });

    // Action button calls stopPropagation (does NOT navigate to /offers/[id]) and returns focus to rightTrigger
    await rightMenu.getByTestId('card-menu-save').click();
    await expect(page).toHaveURL(/\/\?q=/);
    await expect(rightMenu).toHaveCount(0);
    await expect(rightTrigger).toBeFocused();

    // Toggle open & close on trigger returns focus
    await rightTrigger.click();
    await expect(page.getByTestId('card-action-menu')).toBeVisible();
    await rightTrigger.click();
    await expect(page.getByTestId('card-action-menu')).toHaveCount(0);
    await expect(rightTrigger).toBeFocused();

    // 3) Bottom card near bottom nav on shorter 360x640 viewport & scroll -> flips upward right above trigger, not clipped by header or bottom nav
    await page.setViewportSize({ width: 360, height: 640 });
    const lastTrigger = page.getByTestId('card-menu-trigger').nth(5);
    await lastTrigger.scrollIntoViewIfNeeded();
    await lastTrigger.click();
    const bottomMenu = page.getByTestId('card-action-menu');
    await expect(bottomMenu).toBeVisible();
    await expect(bottomMenu).toHaveAttribute('data-valign', 'up');
    const lastTriggerBox = (await lastTrigger.boundingBox())!;
    const bottomMenuBox = (await bottomMenu.boundingBox())!;
    const navBox = (await page.getByRole('navigation', { name: 'Основная навигация' }).boundingBox())!;
    expect(bottomMenuBox.y).toBeGreaterThanOrEqual(0);
    expect(bottomMenuBox.y + bottomMenuBox.height).toBeLessThanOrEqual(navBox.y + 2);
    expect(Math.abs(lastTriggerBox.y - (bottomMenuBox.y + bottomMenuBox.height))).toBeLessThanOrEqual(24);
    expect(bottomMenuBox.x).toBeGreaterThanOrEqual(0);
    expect(bottomMenuBox.x + bottomMenuBox.width).toBeLessThanOrEqual(360);
  });

  test('actuality filter «Подтв. 24 ч» honors 23h59m vs 24h00m/48h, stale shows «Уточнить наличие», clear resets only query', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Deterministic buyer filter flow.');
    await page.clock.setFixedTime(NOW);
    const offers = buildBuyerOffers();
    await mockBuyerSearchApi(page, offers);

    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto('/?q=помидоры');
    await expect(page.getByRole('article')).toHaveCount(6);

    // Explicit «Подтверждено продавцом ...» wording and stale «Уточнить наличие» on 48h card
    await expect(page.getByRole('article').nth(0)).toContainText('В наличии');
    await expect(page.getByRole('article').nth(0)).toContainText('Подтверждено продавцом 23 ч назад');
    await expect(page.getByRole('article').nth(2)).toContainText('Уточнить наличие');
    await expect(page.getByRole('article').nth(2)).toContainText('Подтверждено продавцом 2 дня назад');

    // Toggle «Подтв. 24 ч»: keeps 23h59m, 30m, 2h, 15m (4 cards); excludes 24h00m & 48h
    const filter24h = page.getByTestId('filter-24h-btn');
    await filter24h.click();
    await expect(filter24h).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('article')).toHaveCount(4);
    await expect(page.getByRole('article').nth(0)).toContainText('Помидоры розовые');
    await expect(page.locator('article', { hasText: 'Бычье сердце' })).toHaveCount(0);
    await expect(page.locator('article', { hasText: 'черри фермерские' })).toHaveCount(0);

    // Clear (×) clears ONLY the query and returns to initial search input while preserving active 24h filter on next search
    await page.getByRole('button', { name: 'Очистить' }).click();
    const input = page.locator('#product-query');
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();

    await input.fill('помидоры');
    await input.press('Enter');
    await expect(page.getByTestId('filter-24h-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('article')).toHaveCount(4);
  });
});

test.describe('ASTAP Marketplace UI v5 — Profile, RU/KK Language Segment, PWA Row & Seller Split', () => {
  test('Profile (/more) uses «Профиль», switches RU <-> KK, and hides chevron on PWA install row', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Profile & PWA verification.');
    await page.route('**/api/auth/me*', (route) => route.fulfill({ json: { user: null } }));
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto('/more');

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Профиль');
    await expect(page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link')).toHaveText(['Поиск', 'Рядом', 'Сохранённое', 'Профиль']);

    // Dispatch beforeinstallprompt so PwaInstallRow renders and verify zero right-chevron SVG
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        platforms: string[];
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
      };
      event.platforms = ['web'];
      event.prompt = async () => {};
      event.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
      window.dispatchEvent(event);
    });
    const installRow = page.getByTestId('pwa-install-row');
    await expect(installRow).toBeVisible();
    await expect(installRow.locator('svg')).toHaveCount(1); // Only download icon, zero chevron!

    // Language segment buttons >= 44px and switch RU -> KK cleanly
    const kkBtn = page.getByRole('button', { name: 'Қазақша' });
    const kkBox = (await kkBtn.boundingBox())!;
    expect(Math.round(kkBox.height)).toBeGreaterThanOrEqual(44);
    await kkBtn.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
    await expect(page.getByRole('navigation', { name: 'Негізгі навигация' }).getByRole('link')).toHaveText(['Іздеу', 'Маңайда', 'Таңдаулы', 'Профиль']);
    await expectZeroHorizontalOverflow(page, 'more-kk-360');
  });

  test('Seller separates Overview from Products, offers compact 360 filters + storefront point selector + safe quick actions', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Seller cabinet v5 verification.');
    const seller: SellerView = {
      id: id(500),
      displayName: 'ИП Рашитов',
      locations: [
        { id: id(501), name: 'Павильон 12', addressText: 'ул. Жибек Жолы, 53', type: 'market', geo: { latitude: 43.26, longitude: 76.95 } },
        { id: id(502), name: 'Лавка Тастак', addressText: 'ул. Толе би, 266', type: 'shop', geo: { latitude: 43.24, longitude: 76.89 } },
      ],
    };

    const makeSellerOffer = (
      offerId: string,
      title: string,
      locIndex: 0 | 1,
      status: 'active' | 'inactive',
      stage: 'fresh' | 'ageing' | 'hidden',
      due: boolean,
    ): SellerOfferView => ({
      id: offerId,
      cardId: offerId,
      product: { id: offerId, name: title, nameLocale: 'ru' },
      location: seller.locations[locIndex]!,
      price: { amount: '1500', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
      priceOwn: false,
      wholesale: null,
      pack: null,
      packLabel: null,
      photos: [],
      status,
      buyerVisible: status === 'active' && stage !== 'hidden',
      sellerComment: null,
      revision: 1,
      lastConfirmedAt: NOW.toISOString(),
      actuality: { days: stage === 'hidden' ? 8 : due ? 2 : 0, stage, due },
      removal: null,
      updatedAt: NOW.toISOString(),
    });

    const sellerOffers = [
      makeSellerOffer(id(601), 'Яблоки Апорт', 0, 'active', 'fresh', false),
      makeSellerOffer(id(602), 'Мёд горный', 0, 'active', 'ageing', true),
      makeSellerOffer(id(603), 'Орехи грецкие', 1, 'active', 'hidden', true),
      makeSellerOffer(id(604), 'Курага отборная', 1, 'inactive', 'fresh', false),
    ];

    const confirmedBatches: string[][] = [];
    await page.route('**/api/seller/me*', (route) => route.fulfill({ json: { seller, pilotSellerAllowed: true } }));
    await page.route('**/api/seller/offers?*', (route) => route.fulfill({ json: { offers: sellerOffers } }));
    await page.route('**/api/seller/drafts*', (route) => route.fulfill({ json: { drafts: [] } }));
    await page.route('**/api/seller/feedback-summary*', (route) =>
      route.fulfill({
        json: {
          summary: {
            points: [],
            generatedAt: NOW.toISOString(),
            trackingActive: true,
          },
        },
      }),
    );
    await page.route('**/api/seller/actuality/confirm', async (route) => {
      const body = route.request().postDataJSON() as { cardIds: string[] };
      confirmedBatches.push(body.cardIds);
      return route.fulfill({
        status: 200,
        json: { confirmed: body.cardIds.map((cardId) => ({ cardId, changeSetId: id(799) })), failed: [] },
      });
    });

    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto('/seller');

    // Products view is default and does NOT repeat Overview KPI cards
    await expect(page.getByTestId('seller-products-view')).toBeVisible();
    await expect(page.getByTestId('seller-overview-kpis')).toHaveCount(0);
    await expectZeroHorizontalOverflow(page, 'seller-products-360');

    // Point chips filter by seller trading points (not buyer GPS)
    const pointChip2 = page.getByTestId(`point-chip-${id(502)}`);
    await expect(page.getByTestId('showcase-point-chips')).toBeVisible();
    await pointChip2.click();
    await expect(pointChip2).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId(`seller-card-${id(601)}`)).toHaveCount(0);
    await expect(page.getByTestId(`seller-card-${id(603)}`)).toBeVisible();
    await page.getByTestId('point-chip-all').click();

    // Bulk confirm strictly confirms ONLY eligible visible due card (602), NEVER hidden (603)
    await page.getByTestId('actuality-all').click();
    expect(confirmedBatches).toEqual([[id(602)]]);

    // Status filter «На проверку» shows only visible due card (602)
    await page.getByTestId('showcase-filter-due').click();
    await expect(page.getByTestId(`seller-card-${id(602)}`)).toBeVisible();
    await expect(page.getByTestId(`seller-card-${id(601)}`)).toHaveCount(0);

    // Status filter «Скрыто» shows hidden-by-actuality (603) and deactivated (604) with explicit non-cycling «Вернуть на витрину»
    await page.getByTestId('showcase-filter-hidden').click();
    await expect(page.getByTestId(`seller-card-${id(603)}`)).toBeVisible();
    await expect(page.getByTestId(`seller-card-${id(604)}`)).toBeVisible();
    await expect(page.getByTestId(`seller-card-${id(604)}`).getByTestId('quick-activate')).toBeVisible();

    // Switch to Overview (?view=overview): shows real KPI tiles and points overview
    await page.getByTestId('seller-view-overview').click();
    await expect(page.getByTestId('seller-overview-view')).toBeVisible();
    await expect(page.getByTestId('seller-overview-kpis')).toBeVisible();
    await expect(page.getByTestId('showcase-points-overview')).toBeVisible();
    await expectZeroHorizontalOverflow(page, 'seller-overview-360');
  });
});
