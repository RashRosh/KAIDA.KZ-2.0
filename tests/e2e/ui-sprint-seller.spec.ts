import { expect, test, type Page } from '@playwright/test';
import type { PointDetailsView } from '../../src/modules/locations/details/point-details.contract';
import { templateOpeningHours, unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import type { SellerFeedbackSummary } from '../../src/modules/seller-feedback/contracts/seller-feedback-summary.contract';
import type { SellerComplaintsView } from '../../src/modules/seller-rating/contracts/seller-rating.contract';
import { setLocaleCookie } from './buyer-helpers';
import { offerEditor } from './offer-editor-helpers';

// UI/UX Sprint verification for Seller screens (Tracks A/B/C/D, PO approved 2026-12-30):
// - UI-08-01..03, UI-09, UI-10: Trading Point Editor scroll, empty phone default, hours inheritance, type-first, contacts & Telegram
// - UI-14..17, UI-18-03: Showcase collapsed zero stats, split CTAs, stable add-method sheet, required-first CardEditor,
//   dynamic unit labels, wholesale calculation summary, clean unit picker, compact no-photo preview
// - UI-19-01..03: Dirty-exit guards on /seller/price-list and /seller/batch
// - UI-22-02, UI-23-01..03: Context-aware point-products return, complaints rating thresholds, archive 14-day copy
// - UI-37-01..03: Kazakh CardEditor purity (zero Russian fragments) & compact 360x640 footer
// - Desktop >=1024px 2-column DesktopSplit (1366x768, 1920x1080) + zero horizontal overflow across 320..1920

const id = (n: number) => `b9990000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const daysFromNow = (days: number) => new Date(Date.now() + days * 24 * 3_600_000).toISOString();

const LOGIN_PHONE = '+77019998877';

const point1 = {
  id: id(101),
  name: 'Павильон 12 · Зелёный базар',
  addressText: 'ул. Жибек Жолы, 53',
  type: 'market' as const,
  geo: { latitude: 43.2641, longitude: 76.9532 },
};

const point2 = {
  id: id(102),
  name: 'Магазин на Абая',
  addressText: 'пр. Абая, 44',
  type: 'shop' as const,
  geo: null,
};

const activeOffer: SellerOfferView = {
  id: id(201),
  product: { id: id(401), name: 'Помидоры розовые тепличные' },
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
} as SellerOfferView;

const pausedOffer: SellerOfferView = {
  id: id(202),
  product: { id: id(402), name: 'Огурцы хрустящие' },
  cardId: id(502),
  revision: 1,
  priceOwn: false,
  pack: null,
  packLabel: null,
  wholesale: null,
  location: { id: point1.id, name: point1.name, addressText: point1.addressText },
  price: { amount: '890', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
  sellerComment: null,
  status: 'inactive',
  lastConfirmedAt: ago(10),
  updatedAt: ago(10),
  buyerVisible: false,
  actuality: { days: 0, stage: 'fresh', due: false },
  removal: null,
  photos: [],
} as SellerOfferView;

const archivedOffer: SellerOfferView = {
  id: id(203),
  product: { id: id(403), name: 'Яблоки Апорт архивные' },
  cardId: id(503),
  revision: 1,
  priceOwn: false,
  pack: null,
  packLabel: null,
  wholesale: null,
  location: { id: point1.id, name: point1.name, addressText: point1.addressText },
  price: { amount: '750', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
  sellerComment: null,
  status: 'active',
  lastConfirmedAt: ago(380),
  updatedAt: ago(380),
  buyerVisible: false,
  actuality: { days: 16, stage: 'archived', due: true },
  archive: { archivedAt: ago(44), expiresAt: daysFromNow(28) },
  removal: null,
  photos: [],
} as SellerOfferView;

type MockOptions = {
  locations?: Array<typeof point1 | typeof point2>;
  offers?: SellerOfferView[];
  pointDetails?: PointDetailsView[];
  summary?: SellerFeedbackSummary;
  complaints?: SellerComplaintsView;
  telegram?: { status: 'none' | 'linked'; botAvailable: boolean; username: string | null; lastCheck: null };
};

async function mockSellerEnv(page: Page, options: MockOptions = {}) {
  const locations = options.locations ?? [point1];
  const offers = options.offers ?? [activeOffer, pausedOffer];
  const pointDetails: PointDetailsView[] = options.pointDetails ?? [
    {
      locationId: point1.id,
      contacts: { phone: null, whatsapp: null, telegram: null, telegramLinked: false },
      openingHours: templateOpeningHours(),
      openingHoursNeedsReview: false,
    },
  ];
  const summary: SellerFeedbackSummary = options.summary ?? {
    periodDays: 7,
    generatedAt: ago(0),
    trackingActive: true,
    points: locations.map((loc) => ({
      locationId: loc.id,
      locationName: loc.name,
      routes: 0,
      contacts: { total: 0, phone: 0, whatsapp: 0, telegram: 0 },
      matched: 0,
      problems: 0,
    })),
  };
  const complaints: SellerComplaintsView = options.complaints ?? {
    rating: { count: 0, matchedCount: 0, sharePercent: null, shown: false },
    awaitingCount: 0,
    complaints: [],
    checkCards: null,
  };
  const telegram = options.telegram ?? { status: 'none', botAvailable: true, username: null, lastCheck: null };

  await page.route('**/api/auth/me*', (route) =>
    route.fulfill({ json: { authenticated: true, user: { id: id(900), phone: LOGIN_PHONE, role: 'seller' } } }),
  );
  await page.route('**/api/seller/me*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations } } }),
  );
  await page.route('**/api/seller/points/details*', (route) =>
    route.fulfill({ json: { points: pointDetails, telegramSuggestion: null } }),
  );
  await page.route('**/api/seller/telegram-contact*', (route) =>
    route.fulfill({ json: { telegram } }),
  );
  await page.route('**/api/seller/offers*', (route) =>
    route.fulfill({ json: { offers } }),
  );
  await page.route('**/api/seller/drafts*', (route) =>
    route.fulfill({ json: { drafts: [] } }),
  );
  await page.route('**/api/seller/feedback-summary*', (route) =>
    route.fulfill({ json: { summary } }),
  );
  await page.route('**/api/seller/complaints*', (route) =>
    route.fulfill({ json: complaints }),
  );
  await page.route('**/api/seller/points/*/products*', (route) =>
    route.fulfill({
      json: {
        point: { id: point1.id, name: point1.name, addressText: point1.addressText },
        offers: [activeOffer],
        drafts: [],
        total: 1,
      },
    }),
  );
  await page.route('**/api/markets*', (route) =>
    route.fulfill({
      json: {
        markets: [
          { id: id(601), nameRu: 'Зелёный базар', nameKk: 'Көк базар', addressText: 'Алматы, ул. Жибек Жолы, 53' },
        ],
      },
    }),
  );
  await page.route('**/api/catalog/suggestions*', (route) =>
    route.fulfill({ json: { suggestions: [{ id: id(401), name: 'Помидоры' }, { id: id(404), name: 'Баранина' }] } }),
  );
  await page.route('**/api/push/public-key*', (route) =>
    route.fulfill({ json: { publicKey: null } }),
  );
  await page.route('**/api/seller/card-preview*', (route) =>
    route.fulfill({
      json: {
        previews: [
          {
            locationId: point1.id,
            offer: {
              id: 'preview:1',
              product: { id: null, name: 'Баранина свежая' },
              price: { amount: '4500.00', currency: 'KZT', unit: 'кг' },
              pack: null,
              wholesale: null,
              location: { id: point1.id, name: point1.name, addressText: point1.addressText, geo: point1.geo },
              seller: { id: id(900), displayName: 'Айгерим К.' },
              actuality: { label: 'Подтвердится после публикации', stage: 'fresh' },
              photos: [],
              sellerComment: null,
              contacts: null,
              schedule: null,
            },
          },
        ],
      },
    }),
  );
}

test('UI-08/09/10: trading point form scroll, empty login phone, conditional hours inheritance, type-first, contacts & Telegram', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile RU check for UI-08/09/10');

  // Case 1: source point has UNSET opening hours -> NO hours-inherited-banner on new point
  await mockSellerEnv(page, {
    locations: [point1],
    pointDetails: [
      {
        locationId: point1.id,
        contacts: { phone: null, whatsapp: null, telegram: null, telegramLinked: false },
        openingHours: unsetOpeningHours(),
        openingHoursNeedsReview: false,
      },
    ],
  });

  for (const vp of [{ width: 360, height: 640 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);
    await page.goto('/seller/points');
    await page.getByRole('button', { name: 'Добавить торговую точку' }).click();

    // UI-08-01: full vertical scroll reaches bottom + empty login phone by default
    const form = page.locator('form.body');
    await expect(form).toBeVisible();
    const canScroll = await form.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollHeight > el.clientHeight && el.scrollTop > 0;
    });
    expect(canScroll, `form.body scrollable at ${vp.width}x${vp.height}`).toBe(true);
    await expect(page.getByRole('textbox', { name: 'Телефон', exact: true })).toHaveValue('');
    await expect(page.getByRole('textbox', { name: 'WhatsApp', exact: true })).toHaveValue('');

    // UI-08-02: unset source hours -> do NOT render inherited banner
    await expect(page.getByTestId('hours-inherited-banner')).toHaveCount(0);

    // UI-08-03: single sticky Save button, no redundant bottom «Отмена»; clean Back exits in 1 click
    await expect(page.getByRole('button', { name: 'Сохранить точку' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Отмена', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Назад' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Мои точки' })).toBeVisible();
  }

  // Case 2: source point has KNOWN hours -> inherited banner appears inside hours section + UI-09/10 controls
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockSellerEnv(page, {
    locations: [point1],
    pointDetails: [
      {
        locationId: point1.id,
        contacts: { phone: null, whatsapp: null, telegram: null, telegramLinked: false },
        openingHours: templateOpeningHours(),
        openingHoursNeedsReview: false,
      },
    ],
  });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/seller/points');
  await page.getByRole('button', { name: 'Добавить торговую точку' }).click();

  // UI-09-01: type selector comes BEFORE name, placeholder reacts immediately, market fieldset renders below address
  const typeSelect = page.getByLabel('Тип торговой точки');
  const nameInput = page.getByRole('textbox', { name: 'Название точки', exact: true });
  const order = await page.evaluate(() => {
    const typeEl = document.querySelector('#trading-location-type');
    const nameEl = document.querySelector('#trading-location-name');
    return typeEl && nameEl ? Boolean(typeEl.compareDocumentPosition(nameEl) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
  });
  expect(order).toBe(true);
  await typeSelect.selectOption('market');
  const marketPlaceholder = await nameInput.getAttribute('placeholder');
  await typeSelect.selectOption('shop');
  const shopPlaceholder = await nameInput.getAttribute('placeholder');
  expect(marketPlaceholder).not.toBe(shopPlaceholder);
  await typeSelect.selectOption('market');
  await expect(page.locator('fieldset[data-testid="market-location-fields"] legend')).toBeVisible();

  // UI-09-02/03: unified «Адрес» label without redundant «Сохраним так, как вы написали»
  await expect(page.getByRole('textbox', { name: 'Адрес', exact: true })).toBeVisible();
  await expect(page.getByText('Сохраним так, как вы написали')).toHaveCount(0);

  // UI-10-01 & UI-10-02: consequence text + «Как в поле Телефон» gated on valid phone
  const phoneField = page.getByRole('textbox', { name: 'Телефон', exact: true });
  const waField = page.getByRole('textbox', { name: 'WhatsApp', exact: true });
  await expect(page.getByTestId('chip-same-phone')).toHaveCount(0);
  await phoneField.fill('123');
  await expect(page.getByTestId('chip-same-phone')).toHaveCount(0);
  await phoneField.fill('+7 701 555 44 33');
  await expect(page.locator('#point-phone-notice').getByText(/покупатели смогут звонить на\s+этот\s+номер/i)).toBeVisible();
  const sameBtn = page.getByTestId('chip-same-phone');
  await expect(sameBtn).toHaveText('Как в\u00a0поле Телефон');
  await sameBtn.click();
  await expect(waField).toHaveValue('+7 701 555 44 33');
  await expect(page.locator('#point-whatsapp-notice').getByText(/покупатели смогут писать на\s+этот\s+номер/i)).toBeVisible();
  await expect(page.getByTestId('chip-same-phone')).toHaveCount(0);

  // UI-10-03: Telegram connect button + «Зачем нужен бот» disclosure
  const tgBlock = page.getByTestId('telegram-contact-block');
  await expect(tgBlock.getByRole('button', { name: 'Подключить Telegram' })).toBeVisible();
  await expect(tgBlock.getByTestId('telegram-why-bot').locator('summary')).toHaveText('Зачем нужен бот');

  // UI-08-02: inherited hours banner with working «Изменить» trigger
  const inherited = page.getByTestId('hours-inherited-banner');
  await expect(inherited).toContainText(`Как в\u00a0точке «${point1.name}»`);
  await page.getByTestId('hours-inherited-edit').click();
  await expect(page.getByTestId('hours-editor')).toBeVisible();
  await page.getByTestId('hours-editor').getByRole('button', { name: 'Отмена' }).click();

  // UI-08-03 & UI-19-03: dirty Back triggers unambiguous «Продолжить правку» / «Выйти без сохранения»
  await page.getByRole('button', { name: 'Назад' }).click();
  const discard = page.getByRole('alertdialog');
  await expect(discard).toBeVisible();
  await expect(discard.getByRole('button', { name: 'Продолжить правку', exact: true })).toBeVisible();
  await expect(discard.getByRole('button', { name: 'Выйти без сохранения', exact: true })).toBeVisible();
  await discard.getByRole('button', { name: 'Выйти без сохранения', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Мои точки' })).toBeVisible();
});

test('UI-14/15/16/17/18-03: showcase collapsed zero stats, split CTAs, stable add-method sheet, required-first CardEditor & compact no-photo preview', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile RU check for UI-14..18');
  await mockSellerEnv(page, { locations: [point1], offers: [activeOffer, pausedOffer] });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/seller');

  // UI-14-01 + v5: Products view stays clean so first offer + price sits above the fold at 360x640, while all-zero stats live collapsed in Overview (?view=overview).
  await expect(page.getByTestId('seller-feedback-summary')).toHaveCount(0);
  const firstCard = page.getByTestId(`seller-card-${activeOffer.cardId}`);
  await expect(firstCard).toBeVisible();
  await expect(firstCard).toContainText(/1\s?450\s?₸/);
  const cardBox = await firstCard.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(cardBox!.y).toBeLessThan(640);
  await page.getByTestId('seller-view-overview').click();
  await expect(page.getByTestId('feedback-zero-summary')).toContainText('За 7 дней обращений пока нет');
  await page.getByTestId('seller-view-products').click();
  await expect(firstCard).toBeVisible();

  // UI-14-02 & UI-14-03 (NAV+MORE+ICONS): filled showcase removes duplicate top CTAs; «Добавить» & «Цены» live permanently in 5-item Nav
  await expect(page.getByTestId('showcase-add-cta')).toHaveCount(0);
  await expect(page.getByTestId('showcase-price-list-cta')).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Разделы кабинета' });
  await expect(nav.getByRole('link', { name: 'Цены', exact: true })).toHaveAttribute('href', '/seller/price-list');
  await expect(firstCard.getByTestId('status-published')).toHaveText('На\u00a0витрине');
  await expect(page.getByTestId(`seller-card-${pausedOffer.cardId}`)).toContainText('Включить, чтобы вернуть на витрину');

  // UI-15-01..03: stable method order + visible «Добавить товар» heading + focus return on close via Nav central button
  const addCta = page.getByTestId('nav-add-product');
  await expect(addCta).toHaveText('Добавить');
  await addCta.click();
  const sheet = page.getByRole('dialog', { name: 'Добавить товар', exact: true });
  await expect(sheet.getByRole('heading', { name: 'Добавить товар', exact: true })).toBeVisible();
  await expect(sheet.locator('button[data-testid^="source-"]').first()).toHaveAttribute('data-testid', 'source-manual-input');
  await expect(sheet.getByTestId('source-last-choice')).toHaveCount(0);
  await expect(sheet.getByTestId('source-price-list')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Закрыть' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(addCta).toBeFocused();

  // UI-16-01..03: required fields first, no unverified photo claim, concise CTA & preview labels
  await page.goto('/seller?new=1');
  const editor = offerEditor(page);
  await expect(editor).toBeVisible();
  const fieldOrder = await page.evaluate(() => {
    const title = document.querySelector('input[role="combobox"]')?.getBoundingClientRect().top ?? 0;
    const photoHeading = [...document.querySelectorAll('.lbl')].find((el) => el.textContent?.trim() === 'Фото')?.getBoundingClientRect().top ?? 0;
    return { title, photoHeading };
  });
  expect(fieldOrder.photoHeading).toBeGreaterThan(0);
  expect(fieldOrder.title).toBeLessThan(fieldOrder.photoHeading);
  await expect(editor.getByText('Карточки с фото выбирают чаще')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Проверить карточку' })).toBeVisible();

  // UI-17-01..03: clean unit list with radio arrows + dynamic «Цена за кг, ₸» + wholesale live calculation
  await editor.getByRole('button', { name: 'Цена за' }).click();
  const unitDialog = page.getByRole('dialog', { name: 'Цена за' });
  const radios = unitDialog.getByRole('radio');
  await expect(radios).toHaveText(['Килограмм', 'Литр', 'Штука', 'Упаковка', 'Другая единица']);
  await expect(unitDialog).not.toContainText('₸');
  await expect(radios.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(radios.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(radios.nth(0)).toBeFocused();
  await radios.nth(0).click();

  await expect(editor.getByRole('textbox', { name: 'Цена за кг, ₸', exact: true })).toBeVisible();
  await editor.getByRole('combobox', { name: 'Название товара' }).fill('Баранина свежая');
  await editor.getByRole('textbox', { name: 'Цена за кг, ₸', exact: true }).fill('4500');

  await editor.getByRole('button', { name: 'Оптовая цена', exact: true }).click();
  const wsDialog = page.getByRole('dialog', { name: 'Оптовая цена' });
  await wsDialog.getByRole('textbox', { name: 'Цена за кг, ₸' }).fill('4000');
  await wsDialog.getByRole('textbox', { name: 'Сколько тары в минимальной партии' }).fill('2');
  await wsDialog.getByRole('combobox', { name: 'Тара' }).selectOption('box');
  await wsDialog.getByRole('textbox', { name: 'Вес ящика, кг' }).fill('10');
  await expect(wsDialog.getByTestId('wholesale-calc-summary')).toHaveText('2 ящика × 10 кг = 20 кг');
  await wsDialog.getByRole('button', { name: 'Сохранить' }).click();

  // UI-18-03: compact no-photo preview (omits giant 312x312 empty box)
  const previewBtn = editor.getByTestId('preview-open');
  await expect(previewBtn).toHaveText('Предпросмотр');
  await previewBtn.click();
  await expect(page.getByTestId('card-preview')).toBeVisible();
  const noPhotoBox = await page.getByTestId('offer-no-photo').boundingBox();
  if (noPhotoBox) {
    expect(noPhotoBox.height).toBeLessThan(120);
  }
  await expect(page.getByTestId('card-preview').getByText(/4\s?500\s?₸/).first()).toBeVisible();
  await expect(page.getByTestId('preview-publish')).toHaveText('К проверке');
});

test('UI-19-01..03: dirty-exit guards on /seller/price-list and /seller/batch with hidden-edits filter indicator', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile RU check for UI-19');
  await mockSellerEnv(page, { locations: [point1], offers: [activeOffer, pausedOffer] });
  await page.setViewportSize({ width: 360, height: 640 });

  // Clean /seller/price-list exits immediately without dialog
  await page.goto('/seller/price-list');
  await expect(page.getByLabel(`Цена товара «${activeOffer.product.name}» в тенге`)).toBeVisible();
  await page.getByRole('button', { name: 'Назад' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/seller$/);

  // Dirty /seller/price-list guards Escape & Back, preserves edits on stay, and shows hidden edited count under filter
  await page.goto('/seller/price-list');
  const priceInput = page.getByLabel(`Цена товара «${activeOffer.product.name}» в тенге`);
  await priceInput.fill('1550');
  await page.getByLabel('Поиск по прайс-листу').fill('Огурцы');
  await expect(page.getByTestId('price-list-status')).toContainText('Изменено: 1 (скрыто фильтром: 1)');
  await page.getByLabel('Поиск по прайс-листу').fill('');

  await page.keyboard.press('Escape');
  const priceDiscard = page.getByRole('alertdialog');
  await expect(priceDiscard).toBeVisible();
  await priceDiscard.getByRole('button', { name: 'Продолжить правку', exact: true }).click();
  await expect(priceDiscard).toHaveCount(0);
  await expect(priceInput).toHaveValue('1550');

  await page.getByRole('button', { name: 'Назад' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Выйти без сохранения', exact: true }).click();
  await expect(page).toHaveURL(/\/seller$/);

  // Clean /seller/batch exits immediately without dialog
  await page.goto('/seller/batch');
  await expect(page.getByTestId('batch-item-0')).toBeVisible();
  await page.getByRole('button', { name: 'Назад' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/seller$/);

  // Dirty /seller/batch guards Back, Escape, and /seller/price-list link
  await page.goto('/seller/batch');
  const row0Title = page.getByTestId('batch-item-0').getByLabel('Товар', { exact: true });
  await row0Title.fill('Баранина');
  await page.getByTestId('batch-price-list-link').click();
  const batchDiscard = page.getByRole('alertdialog');
  await expect(batchDiscard).toBeVisible();
  await batchDiscard.getByRole('button', { name: 'Продолжить правку', exact: true }).click();
  await expect(batchDiscard).toHaveCount(0);
  await expect(row0Title).toHaveValue('Баранина');

  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Выйти без сохранения', exact: true }).click();
  await expect(page).toHaveURL(/\/seller$/);
});

test('UI-22-02 & UI-23-01..03: context-aware point-products return, complaints rating thresholds, archive 14-day copy', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile RU check for UI-22/23');
  await page.setViewportSize({ width: 360, height: 640 });

  // UI-22-02: ?from=showcase vs ?from=points vs direct fallback
  await mockSellerEnv(page, { locations: [point1], offers: [activeOffer] });
  await page.goto(`/seller/points/${point1.id}/products?from=showcase`);
  await expect(page.getByTestId('point-products')).toBeVisible();
  await page.getByRole('button', { name: 'Назад к витрине' }).click();
  await expect(page).toHaveURL(/\/seller$/);

  await page.goto(`/seller/points/${point1.id}/products?from=points`);
  await expect(page.getByTestId('point-products')).toBeVisible();
  await page.getByRole('button', { name: 'Назад к\u00a0точкам' }).click();
  await expect(page).toHaveURL(/\/seller\/points$/);

  await page.goto(`/seller/points/${point1.id}/products`);
  await expect(page.getByTestId('point-products')).toBeVisible();
  await page.getByRole('button', { name: 'Назад к\u00a0точкам' }).click();
  await expect(page).toHaveURL(/\/seller\/points$/);

  // UI-23-01 & UI-23-02: count=0 -> «Пока нет оценок» (never «0 из 5»), «Жалоб нет» before rating, no privacy note when empty
  await page.goto('/seller/complaints');
  await expect(page.getByTestId('complaints-empty')).toContainText('Жалоб нет');
  await expect(page.getByTestId('seller-rating-value')).toHaveText('Пока нет оценок');
  await expect(page.getByTestId('seller-complaints')).not.toContainText('0 из 5');
  await expect(page.getByTestId('complaints-privacy')).toHaveCount(0);
  const emptyBeforeRating = await page.evaluate(() => {
    const emptyEl = document.querySelector('[data-testid="complaints-empty"]');
    const ratingEl = document.querySelector('[data-testid="seller-rating-value"]');
    return emptyEl && ratingEl ? Boolean(emptyEl.compareDocumentPosition(ratingEl) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
  });
  expect(emptyBeforeRating).toBe(true);

  // count=3 -> «Получено 3 оценки. Рейтинг появится после 5»
  await page.unroute('**/api/seller/complaints*');
  await page.route('**/api/seller/complaints*', (route) =>
    route.fulfill({
      json: {
        rating: { count: 3, matchedCount: 3, sharePercent: null, shown: false },
        awaitingCount: 0,
        complaints: [],
        checkCards: null,
      },
    }),
  );
  await page.reload();
  await expect(page.getByTestId('seller-rating-value')).toHaveText('Получено 3 оценки. Рейтинг появится после 5');

  // UI-23-03: empty archive («Архив» clean title + 14-day vs 7-day explanation) & non-empty deletion date + «Восстановить»
  await page.goto('/seller/archive');
  await expect(page.getByRole('heading', { level: 1, name: 'Архив', exact: true })).toBeVisible();
  await expect(page.getByTestId('archive-empty')).toContainText('14 дней');
  await expect(page.getByTestId('archive-empty')).toContainText('7 дней');
  await expect(page.getByTestId('archive-empty')).not.toContainText('В архиве пусто.');

  await page.unroute('**/api/seller/offers*');
  await page.route('**/api/seller/offers*', (route) => route.fulfill({ json: { offers: [archivedOffer] } }));
  await page.reload();
  const row = page.getByTestId(`archive-row-${archivedOffer.cardId}`);
  await expect(row).toContainText('Удалится');
  await expect(row).toContainText('Восстановить');
});

test('UI-37-01..03: Kazakh CardEditor has zero Russian fragments and compact 360x640 footer', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile KK check for UI-37');
  await setLocaleCookie(page.context(), 'kk');
  await mockSellerEnv(page, { locations: [point1], offers: [activeOffer] });
  await page.setViewportSize({ width: 360, height: 640 });

  await page.goto('/seller?new=1');
  const editor = offerEditor(page);
  await expect(editor).toBeVisible();
  const kkTitle = editor.getByRole('combobox', { name: 'Тауар атауы' });
  await kkTitle.fill('Қой еті');
  await kkTitle.blur();
  await editor.getByRole('button', { name: 'Баға бірлігі' }).click();
  await page.getByRole('dialog', { name: 'Баға бірлігі' }).getByRole('radio', { name: 'Килограмм' }).click();
  await editor.getByRole('textbox', { name: /Баға|бағасы/i }).fill('4500');

  const bodyText = await page.locator('.kaida-app').innerText();
  for (const russianLeak of [
    'необязательно',
    'Выбрана автоматически',
    'Проверить карточку',
    'Предпросмотр',
    'Добавить фото',
    'Сохранить черновик',
    'Оптовая цена',
    'Название товара',
  ]) {
    expect(bodyText, `KK CardEditor leaked Russian "${russianLeak}"`).not.toContain(russianLeak);
  }

  await expect(editor.getByTestId('preview-open')).toHaveText('Алдын ала көру');
  await expect(editor.getByRole('button', { name: 'Карточканы тексеру' })).toBeVisible();
  const footerHeight = await page.locator('.foot').evaluate((el) => el.getBoundingClientRect().height);
  expect(footerHeight).toBeLessThan(180);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('Desktop >=1024px 2-column DesktopSplit (1366x768 & 1920x1080) and zero horizontal overflow across 320..1920', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop split and full responsive width matrix');
  await mockSellerEnv(page, { locations: [point1, point2], offers: [activeOffer, pausedOffer] });

  // Verify 2-column DesktopSplit side-by-side at 1366x768 and 1920x1080
  for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(vp);

    await page.goto('/seller?view=overview');
    await expect(page.locator('.kaida-desktop-split')).toBeVisible();
    const showcaseSplit = await page.locator('.kaida-desktop-split').evaluate((el) => {
      const main = el.querySelector('.kaida-desktop-main')?.getBoundingClientRect();
      const side = el.querySelector('.kaida-desktop-side')?.getBoundingClientRect();
      return { mainLeft: main?.left ?? 0, sideLeft: side?.left ?? 0, sideWidth: side?.width ?? 0 };
    });
    expect(showcaseSplit.sideWidth, `showcase side width at ${vp.width}`).toBeGreaterThan(200);
    expect(showcaseSplit.sideLeft, `showcase side right of main at ${vp.width}`).toBeGreaterThan(showcaseSplit.mainLeft);

    await page.goto('/seller?new=1');
    await expect(page.getByTestId('card-live-preview')).toBeVisible();
    const editorSplit = await page.locator('.kaida-desktop-split').evaluate((el) => {
      const main = el.querySelector('.kaida-desktop-main')?.getBoundingClientRect();
      const side = el.querySelector('.kaida-desktop-side')?.getBoundingClientRect();
      return { mainLeft: main?.left ?? 0, sideLeft: side?.left ?? 0, sideWidth: side?.width ?? 0 };
    });
    expect(editorSplit.sideWidth, `editor side width at ${vp.width}`).toBeGreaterThan(200);
    expect(editorSplit.sideLeft, `editor side right of main at ${vp.width}`).toBeGreaterThan(editorSplit.mainLeft);

    await page.goto('/seller/points');
    await page.getByRole('button', { name: `Изменить торговую точку ${point1.name}` }).click();
    await expect(page.getByTestId('point-live-summary')).toBeVisible();
    const pointSplit = await page.locator('.kaida-desktop-split').evaluate((el) => {
      const main = el.querySelector('.kaida-desktop-main')?.getBoundingClientRect();
      const side = el.querySelector('.kaida-desktop-side')?.getBoundingClientRect();
      return { mainLeft: main?.left ?? 0, sideLeft: side?.left ?? 0, sideWidth: side?.width ?? 0 };
    });
    expect(pointSplit.sideWidth, `point side width at ${vp.width}`).toBeGreaterThan(200);
    expect(pointSplit.sideLeft, `point side right of main at ${vp.width}`).toBeGreaterThan(pointSplit.mainLeft);
  }

  // Zero horizontal overflow across 320, 360, 390, 430, 768, 1366, 1920 on key seller routes
  const widths = [320, 360, 390, 430, 768, 1366, 1920] as const;
  const routes = ['/seller', '/seller?view=overview', '/seller?new=1', '/seller/points', '/seller/price-list', '/seller/batch', '/seller/complaints', '/seller/archive'] as const;
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator('header.bar')).toBeVisible();
    for (const width of widths) {
      await page.setViewportSize({ width, height: width >= 1024 ? 900 : 760 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal overflow on ${route} at ${width}px`).toBeLessThanOrEqual(1);
    }
  }
});
