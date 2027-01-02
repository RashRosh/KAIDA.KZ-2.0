import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '../../src/modules/offers/drafts/offer-draft.contract';

// E1 · S01/S15/S16 source parity (docs/slices/design-seller-showcase): the new cabinet frame and «Моя витрина»,
// «Актуальность», «Архив» with every card state; 360 px and 320 px + 200% screenshots for the PO's acceptance.
// The data paths stay covered by seller-showcase-editor, offer-actuality and actuality-words.

const id = (n: number) => `e1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const point = (n: number, name: string) => ({ id: id(100 + n), name, addressText: 'ул. Рыскулова, 58' });
const stageOf = (hours: number) => hours >= 336 ? 'archived' : hours >= 168 ? 'hidden' : hours >= 48 ? 'ageing' : 'fresh';

function offer(n: number, card: number, name: string, amount: string | null, at: ReturnType<typeof point>, hours: number, extra: Partial<SellerOfferView> = {}): SellerOfferView {
  return {
    id: id(n), product: { id: null, name }, cardId: id(500 + card), revision: 1, priceOwn: false, pack: null, packLabel: null, wholesale: null,
    location: at, price: amount ? { amount, currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } } : null,
    sellerComment: 'Свежие, утренний привоз', status: 'active', lastConfirmedAt: ago(hours), updatedAt: ago(hours),
    buyerVisible: hours < 168, actuality: { days: Math.floor(hours / 24), stage: stageOf(hours), due: hours >= 24 }, removal: null,
    ...extra,
  } as SellerOfferView;
}

const p12 = point(1, 'Павильон 12');
const l4 = point(2, 'Лоток 4');
const home = point(3, 'Дом. точка');
const seller = { id: id(900), displayName: 'Айгерим К.', locations: [p12, l4, home].map((p) => ({ ...p, type: 'market', geo: null })) };

const offers: SellerOfferView[] = [
  offer(1, 1, 'Помидоры розовые тепличные', '1450', p12, 2, { photos: [{ id: id(40) }] }),
  offer(2, 1, 'Помидоры розовые тепличные', '1450', l4, 2, { photos: [{ id: id(40) }] }),
  offer(3, 2, 'Помидоры «Бычье сердце» отборные, ящик 3 кг', '650', l4, 30, { status: 'inactive', photos: [{ id: id(41) }] }),
  offer(4, 3, 'Огурцы грунтовые', '520', p12, 96, { photos: [{ id: id(41) }] }),
  offer(5, 4, 'Мёд горный, 500 г', '4500', home, 192, { sellerComment: null }),
  offer(6, 5, 'Курут домашний, шарики', '3000', home, 5, { removal: { reason: 'photo_mismatch', comment: null, removedAt: ago(1) } }),
  // seller-archive: the server sends the archive date and the 30-day expiry with an archived card.
  offer(7, 6, 'Яблоки «Апорт»', '700', home, 400, { archive: { archivedAt: ago(400 - 336), expiresAt: ago(400 - 336 - 720) } }),
];
const drafts: OfferDraftView[] = [
  { id: id(60), createdAt: ago(3), updatedAt: ago(3), payload: { title: 'Помидоры алматинские, грунт', productId: null, price: '890', unit: { code: 'kg' }, pack: null, sellerComment: '', photoIds: [], points: [{ locationId: l4.id, ownPrice: null }] } },
  { id: id(61), createdAt: ago(4), updatedAt: ago(4), payload: { title: '', productId: null, price: '', unit: null, pack: null, sellerComment: '', photoIds: [], points: [] } },
];

async function mock(page: Page, data: { offers?: SellerOfferView[]; drafts?: OfferDraftView[]; me?: 'ok' | 'anonymous' | 'error' } = {}) {
  for (const [n, file] of [[40, 'tomatoes'], [41, 'bullheart']] as const) {
    const svg = await readFile(`tests/fixtures/design-search/${file}.svg`, 'utf8');
    await page.route(`**/media/photos/${id(n)}/thumb`, (route) => route.fulfill({ contentType: 'image/svg+xml', body: svg }));
  }
  await page.route('**/api/seller/me?*', (route) => data.me === 'anonymous' ? route.fulfill({ status: 401, json: {} })
    : data.me === 'error' ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { seller } }));
  await page.route('**/api/seller/offers?*', (route) => route.fulfill({ json: { offers: data.offers ?? offers } }));
  await page.route('**/api/seller/drafts', (route) => route.fulfill({ json: { drafts: data.drafts ?? drafts } }));
}

async function shot(page: Page, info: { outputPath: (name: string) => string }, name: string, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  // The phone column scrolls inside `main`; a full-page shot needs the column at its content height.
  if (fullPage) {
    await page.addStyleTag({ content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>main.body{overflow:visible!important;flex:none}' });
  }
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage, animations: 'disabled' });
}

async function noOverflow(page: Page) {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `width ${width}`).toBe(false);
  }
  await page.setViewportSize({ width: 360, height: 800 });
}

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Source viewport driven explicitly.');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('S01.ST04–ST08: frame, task with one tap, tabs, every card state, nav', async ({ page }, info) => {
  await mock(page);
  await page.goto('/seller');
  const title = page.getByRole('heading', { level: 1, name: 'Моя витрина' });
  await expect(title).toBeVisible();
  await expect(title).toHaveCSS('font-size', '22px');
  const nav = page.getByRole('navigation', { name: 'Разделы кабинета' });
  await expect(nav.getByRole('link')).toHaveCount(4);
  await expect(nav.getByTestId('nav-add-product')).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Витрина' })).toHaveAttribute('aria-current', 'page');
  // actuality-words Q1 / CJM P2-14.2: the one tap stays on the showcase.
  const task = page.getByTestId('actuality-task');
  await expect(task.getByRole('button', { name: 'Подтвердить цену и\u00a0наличие · 1' })).toBeVisible();
  await expect(task.getByRole('button', { name: 'Проверить по\u00a0одному' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Все · 7' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Черновики · 2' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Архив · 1' })).toBeVisible();
  const card = (n: number) => page.getByTestId(`seller-card-${id(500 + n)}`);
  await expect(card(1).getByText('2 точки · Лоток 4, Павильон 12')).toBeVisible();
  await expect(card(1).getByTestId('status-published')).toBeVisible();
  await expect(card(1).getByText('Подтверждено продавцом 2 ч назад')).toBeVisible();
  await expect(card(2).getByText('Выключено')).toBeVisible();
  await expect(card(3).getByText('Подтвердите актуальность')).toBeVisible();
  await expect(card(4).getByText('Нужно подтвердить')).toBeVisible();
  await expect(card(4).getByText(/Без комментария\. Неполная карточка/)).toBeVisible();
  await expect(card(5).getByText('Снято оператором.')).toBeVisible();
  await expect(card(5).getByRole('button', { name: /^Добавить фотографии/ })).toBeVisible();
  const m = await card(1).evaluate((el) => {
    const thumb = el.querySelector('img')!.parentElement!.getBoundingClientRect();
    const title = getComputedStyle(el.querySelector('[id^="card-"]')!);
    return { thumb: [Math.round(thumb.width), Math.round(thumb.height)], title: title.fontSize, radius: getComputedStyle(el).borderRadius };
  });
  expect(m).toEqual({ thumb: [72, 72], title: '16px', radius: '12px' });
  const navBox = await nav.getByRole('link', { name: 'Точки' }).boundingBox();
  expect(Math.round(navBox!.height)).toBeGreaterThanOrEqual(44);
  await noOverflow(page);
  await shot(page, info, 'S01-ST04-all-360');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('S01.ST07: drafts tab', async ({ page }, info) => {
  await mock(page);
  await page.goto('/seller?tab=drafts');
  await expect(page.getByRole('link', { name: 'Черновики · 2' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId(`seller-draft-${id(60)}`).getByText('Всё заполнено — можно опубликовать')).toBeVisible();
  await expect(page.getByTestId(`seller-draft-${id(61)}`).getByText('Без названия')).toBeVisible();
  await shot(page, info, 'S01-ST07-drafts-360', false);
});

test('S01.ST02 empty, ST01 guest, ST03 error', async ({ page }, info) => {
  await mock(page, { offers: [], drafts: [] });
  await page.goto('/seller');
  await expect(page.getByRole('heading', { name: 'Покажите товары покупателям рядом' })).toBeVisible();
  await shot(page, info, 'S01-ST02-empty-360', false);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mock(page, { me: 'anonymous' });
  await page.goto('/seller');
  await expect(page.getByRole('link', { name: 'Войти' })).toBeVisible();
  await shot(page, info, 'S01-ST01-guest-360', false);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mock(page, { me: 'error' });
  await page.goto('/seller');
  await expect(page.locator('.banner.err[role="alert"]')).toContainText('Не удалось загрузить предложения');
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
  await shot(page, info, 'S01-ST03-error-360', false);
});

test('S15: list with hidden card, per-card actions, error; empty', async ({ page }, info) => {
  await mock(page);
  await page.route('**/api/seller/offers/reconfirm', (route) => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/seller/cards/reconfirm', (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto('/seller?actuality=1');
  await expect(page.getByRole('heading', { level: 1, name: 'Актуальность · 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Назад' })).toBeVisible();
  await expect(page.getByTestId('actuality-expired-visibility')).toContainText('Просроченные карточки');
  const row = page.getByTestId(`actuality-row-${id(503)}`);
  await expect(row.getByRole('button', { name: 'Товар есть, цена та же: Огурцы грунтовые' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Изменить: Огурцы грунтовые' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подтвердить цену и\u00a0наличие · 1' })).toBeVisible();
  await expect(page.getByText('Как работает актуальность')).toBeVisible();
  await noOverflow(page);
  await shot(page, info, 'S15-ST02-list-360');
  await row.getByRole('button', { name: 'Товар есть, цена та же: Огурцы грунтовые' }).click();
  await expect(page.locator('main [role="alert"]')).toBeVisible();
  await shot(page, info, 'S15-ST03-error-360');
  await page.setViewportSize({ width: 360, height: 800 });
  await mock(page, { offers: offers.filter((item) => !item.actuality.due) });
  await page.goto('/seller?actuality=1');
  await expect(page.getByRole('heading', { name: 'Всё актуально' })).toBeVisible();
  await shot(page, info, 'S15-ST01-empty-360', false);
});

test('S16: archive list and empty', async ({ page }, info) => {
  await mock(page);
  await page.goto('/seller?tab=archive');
  await expect(page.getByRole('heading', { level: 1, name: 'Архив · 1' })).toBeVisible();
  await expect(page.getByTestId(`archive-row-${id(506)}`)).toContainText('Яблоки «Апорт»');
  await shot(page, info, 'S16-ST02-list-360', false);
  await mock(page, { offers: offers.filter((item) => item.actuality.stage !== 'archived') });
  await page.goto('/seller?tab=archive');
  await expect(page.getByRole('heading', { level: 1, name: 'Архив', exact: true })).toBeVisible();
  await expect(page.getByTestId('archive-empty')).toContainText('14 дней');
  await shot(page, info, 'S16-ST01-empty-360', false);
});

test('320 px + 200%: showcase and actuality stay one column, no overflow', async ({ page }, info) => {
  await mock(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/seller');
  await page.addStyleTag({ content: 'html{font-size:200% !important}' });
  await expect(page.getByTestId('actuality-task')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  // At large text the title moves under the photo instead of breaking words into a narrow column.
  const titleWidth = await page.locator('[data-testid^="seller-card-"] [id^="card-"]').first().evaluate((el) => el.getBoundingClientRect().width);
  expect(titleWidth).toBeGreaterThan(200);
  await shot(page, info, 'S01-all-320-200pct', true);
  await page.goto('/seller?actuality=1');
  await page.addStyleTag({ content: 'html{font-size:200% !important}' });
  await expect(page.getByRole('heading', { level: 1, name: 'Актуальность · 2' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await shot(page, info, 'S15-list-320-200pct', true);
  await page.goto('/seller?tab=archive');
  await page.addStyleTag({ content: 'html{font-size:200% !important}' });
  await expect(page.getByRole('heading', { level: 1, name: 'Архив · 1' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  const archiveTitle = await page.getByTestId(`archive-row-${id(506)}`).getByText('Яблоки «Апорт»').evaluate((el) => el.getBoundingClientRect().width);
  expect(archiveTitle).toBeGreaterThan(200);
  await shot(page, info, 'S16-list-320-200pct', true);
});

test('frame on unmigrated seller screens: points and more get the new nav', async ({ page }, info) => {
  await mock(page);
  await page.route('**/api/seller/locations**', (route) => route.fulfill({ json: { locations: [] } }));
  await page.goto('/seller/more');
  await expect(page.getByRole('heading', { level: 1, name: 'Профиль' })).toHaveCSS('font-size', '22px');
  await expect(page.getByRole('navigation', { name: 'Разделы кабинета' }).getByRole('link', { name: 'Профиль' })).toHaveAttribute('aria-current', 'page');
  await shot(page, info, 'frame-more-360', false);
  await page.goto('/seller/points');
  await expect(page.getByRole('heading', { level: 1, name: 'Мои точки' })).toHaveCSS('font-size', '22px');
  await expect(page.getByRole('navigation', { name: 'Разделы кабинета' }).getByRole('link', { name: 'Точки' })).toHaveAttribute('aria-current', 'page');
  await shot(page, info, 'frame-points-360', false);
});
