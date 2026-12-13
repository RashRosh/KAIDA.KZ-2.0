import { expect, test, type APIRequestContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { returningVisitorState } from './browser-state';
import { fillOfferFields, offerEditor, publishButton } from './offer-editor-helpers';

test.use({ deviceScaleFactor: 2 });
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile RU acceptance');
  await page.setViewportSize({ width: 360, height: 800 });
});

async function signIn(request: APIRequestContext, phone: string) {
  const issued = await request.post('/api/auth/otp/request', { data: { phone } });
  expect(issued.status()).toBe(201);
  const { challenge, delivery } = await issued.json() as { challenge: { id: string }; delivery: { code: string } };
  const verified = await request.post('/api/auth/otp/verify', { data: { challengeId: challenge.id, code: delivery.code } });
  expect(verified.ok()).toBe(true);
}

async function cleanup(pool: Pool, sellerPhone: string, buyerPhone: string | null) {
  const owned = 'SELECT id FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164=$1)';
  await pool.query(`DELETE FROM visit_outcomes WHERE seller_id IN (${owned})`, [sellerPhone]);
  await pool.query(`DELETE FROM offer_reports WHERE card_id IN (SELECT card_id FROM offers WHERE seller_id IN (${owned}))`, [sellerPhone]);
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${owned}))`, [sellerPhone]);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${owned})`, [sellerPhone]);
  await pool.query(`DELETE FROM offer_drafts WHERE seller_id IN (${owned})`, [sellerPhone]);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${owned})`, [sellerPhone]);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${owned})`, [sellerPhone]);
  await pool.query(`DELETE FROM sellers WHERE id IN (${owned})`, [sellerPhone]);
  const phones = buyerPhone ? [sellerPhone, buyerPhone] : [sellerPhone];
  await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164=ANY($1::text[]))', [phones]);
  await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=ANY($1::text[])', [phones]);
  await pool.query('DELETE FROM users WHERE phone_e164=ANY($1::text[])', [phones]);
}

async function withSeller(page: Page, phone: string, run: (pool: Pool, sellerId: string) => Promise<void>, buyerPhone: string | null = null) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    await cleanup(pool, phone, buyerPhone);
    await signIn(page.request, phone);
    const seller = await pool.query<{ id: string }>(
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'Витрина навигации' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    await run(pool, seller.rows[0]!.id);
  } finally {
    try {
      await cleanup(pool, phone, buyerPhone);
    } finally {
      await pool.end();
    }
  }
}

async function addPoint(pool: Pool, sellerId: string, name: string) {
  const point = await pool.query<{ id: string }>(
    "INSERT INTO locations (seller_id, name, address_text, type, latitude, longitude) VALUES ($1, $2, 'Алматы', 'shop', 43.25, 76.95) RETURNING id",
    [sellerId, name],
  );
  return point.rows[0]!.id;
}

async function addOffer(pool: Pool, sellerId: string, pointId: string, title: string, cardId?: string) {
  const offer = await pool.query<{ id: string; card_id: string }>(
    `INSERT INTO offers (seller_id, location_id, title, title_search, card_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
     VALUES ($1, $2, $3, lower($3), coalesce($4::uuid, gen_random_uuid()), 1200, 'KZT', 'kg', 'active', now()) RETURNING id, card_id`,
    [sellerId, pointId, title, cardId ?? null],
  );
  return offer.rows[0]!;
}

async function captureLayout(page: Page, surface: Locator, info: TestInfo, name: string) {
  async function capture(suffix: string) {
    await page.evaluate(() => document.fonts.ready);
    await surface.scrollIntoViewIfNeeded();
    const layout = await surface.evaluate((root) => {
      const width = document.documentElement.clientWidth;
      const elements = [root, ...root.querySelectorAll('div, h1, h2, p, button, a, input, label')];
      const heading = document.querySelector('.kaida-app h1');
      if (heading) elements.push(heading);
      const clipped = elements.filter((element) => {
        if (element.matches('label.vh') && getComputedStyle(element).position === 'absolute') return false;
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        // The editable text of a native search field scrolls horizontally.
        const clipsContent = !element.matches('input') && element.scrollWidth > element.clientWidth + 1;
        return rect.left < -1 || rect.right > width + 1 || clipsContent;
      }).map((element) => element.getAttribute('data-testid') ?? element.textContent?.trim());
      const smallTargets = [...root.querySelectorAll('button, a, input')].filter((element) => {
        const rect = element.getBoundingClientRect();
        return Math.round(rect.width) < 44 || Math.round(rect.height) < 44;
      }).map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim());
      return { documentFits: document.documentElement.scrollWidth <= width + 1, clipped, smallTargets };
    });
    expect(layout).toEqual({ documentFits: true, clipped: [], smallTargets: [] });
    await page.screenshot({ path: info.outputPath(`${name}-${suffix}.png`), animations: 'disabled' });
  }

  await expect(surface).toBeVisible();
  await capture('360');
  await page.setViewportSize({ width: 320, height: 800 });
  const enlarged = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  try {
    await capture('320-text-200');
  } finally {
    await enlarged.evaluate((node) => { node.parentNode?.removeChild(node); });
    await page.setViewportSize({ width: 360, height: 800 });
  }
}

test('a small showcase with one point has neither search nor point chips', async ({ page }) => {
  await withSeller(page, '+77000995101', async (pool, sellerId) => {
    const point = await addPoint(pool, sellerId, 'Одна точка');
    const offer = await addOffer(pool, sellerId, point, 'Яблоки');
    await page.goto('/seller');
    await expect(page.getByTestId(`seller-card-${offer.card_id}`)).toBeVisible();
    await expect(page.getByTestId('showcase-search')).toHaveCount(0);
    await expect(page.getByTestId('showcase-point-chips')).toHaveCount(0);
  });
});

test('showcase search combines with point chips, shows tab counts, and survives a card visit', async ({ page }, info) => {
  await withSeller(page, '+77000995102', async (pool, sellerId) => {
    const left = await addPoint(pool, sellerId, 'Северная торговая точка');
    const right = await addPoint(pool, sellerId, 'Южная торговая точка');
    const honey = await addOffer(pool, sellerId, left, 'Мёд цветочный');
    await addOffer(pool, sellerId, left, 'Яблоки');
    await addOffer(pool, sellerId, left, 'Груши');
    await addOffer(pool, sellerId, right, 'Сливы');
    await addOffer(pool, sellerId, right, 'Персики');
    const shared = await addOffer(pool, sellerId, right, 'Абрикосы');
    await addOffer(pool, sellerId, left, 'Абрикосы', shared.card_id);
    const draft = await page.request.post('/api/seller/drafts', { data: {
      title: 'Ранние ягоды', productId: null, price: '', unit: null, pack: null,
      sellerComment: '', photoIds: [], points: [{ locationId: right, ownPrice: null }],
    } });
    expect(draft.status()).toBe(201);

    await page.goto('/seller');
    const rows = page.getByTestId(/^seller-(card|draft)-/);
    const search = page.getByRole('searchbox', { name: 'Поиск по моим товарам' });
    const clear = page.getByTestId('showcase-search-clear');
    const all = page.getByTestId('point-chip-all');
    const north = page.getByTestId(`point-chip-${left}`);
    const south = page.getByTestId(`point-chip-${right}`);
    const card = page.getByTestId(`seller-card-${honey.card_id}`);
    const empty = page.getByTestId('showcase-filter-empty');
    await expect(rows).toHaveCount(7);
    await expect(search).toBeVisible();
    await expect(all).toHaveText('Все точки · 7');
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(north).toHaveText('Северная торговая точка · 4');
    await expect(south).toHaveText('Южная торговая точка · 4');
    await captureLayout(page, page.getByTestId('showcase-filters'), info, 'showcase');

    await search.fill('МЕД');
    await expect(rows).toHaveCount(1);
    await expect(card).toBeVisible();
    await expect(rows.first()).toHaveAttribute('data-testid', `seller-card-${honey.card_id}`);
    await clear.click();
    await expect(rows).toHaveCount(7);
    await search.fill('Нет такого товара');
    await expect(empty).toContainText('По запросу «Нет такого товара» ничего не найдено');
    await empty.getByRole('button', { name: 'Сбросить' }).click();
    await expect(rows).toHaveCount(7);

    await north.click();
    await expect(north).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(4);
    await search.fill('МЕД');
    await expect(rows).toHaveCount(1);
    await card.getByRole('button').first().click();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(search).toHaveValue('МЕД');
    await expect(north).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(1);

    await south.click();
    await expect(rows).toHaveCount(0);
    await expect(empty).toContainText('В точке «Южная торговая точка» по запросу «МЕД» ничего не найдено');
    await captureLayout(page, page.getByTestId('showcase-filters'), info, 'showcase-filter-empty');
    await empty.getByRole('button', { name: 'Сбросить' }).click();
    await expect(search).toHaveValue('');
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(7);

    await page.getByRole('link', { name: 'Черновики · 1' }).click();
    await expect(all).toHaveText('Все точки · 1');
    await expect(north).toHaveText('Северная торговая точка · 0');
    await expect(south).toHaveText('Южная торговая точка · 1');
    await search.fill('южная');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Ранние ягоды');
    await clear.click();
    await north.click();
    await expect(empty).toContainText('В точке «Северная торговая точка» пока нет карточек');
    await empty.getByRole('button', { name: 'Показать все точки' }).click();
    await expect(rows).toHaveCount(1);
  });
});

test('a seller can open a complaint’s card, fix its price and reply after returning', async ({ page, browser, baseURL }, info) => {
  const buyerPhone = '+77000995104';
  await withSeller(page, '+77000995103', async (pool, sellerId) => {
    const point = await addPoint(pool, sellerId, 'Точка у рынка');
    const title = 'Клубника для жалобы';
    const offer = await addOffer(pool, sellerId, point, title);
    const buyer = await browser.newContext({ baseURL, storageState: returningVisitorState, viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
    try {
      await signIn(buyer.request, buyerPhone);
      const buyerPage = await buyer.newPage();
      await buyerPage.goto(`/offers/${offer.id}`);
      await buyerPage.getByTestId('outcome-problem').click();
      await buyerPage.getByRole('button', { name: 'Цена другая', exact: true }).click();
      await buyerPage.getByRole('button', { name: 'Отправить', exact: true }).click();
      await expect(buyerPage.getByText('Сообщение отправлено', { exact: true })).toBeVisible();
    } finally {
      await buyer.close();
    }

    await page.goto('/seller/complaints');
    const screen = page.getByTestId('seller-complaints');
    const complaint = screen.getByRole('article').filter({ hasText: title });
    const openCard = complaint.getByRole('link', { name: 'Открыть карточку' });
    const cardHref = `/seller?card=${offer.card_id}&back=%2Fseller%2Fcomplaints`;
    await expect(openCard).toHaveAttribute('href', cardHref);
    await captureLayout(page, complaint, info, 'complaints-open-card');
    await openCard.click();
    await expect(page).toHaveURL(new URL(cardHref, baseURL).href);
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(/\/seller\/complaints$/);

    await openCard.click();
    await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
    await fillOfferFields(page, { price: '1350' });
    await offerEditor(page).getByRole('button', { name: 'Проверить и сохранить' }).click();
    await expect(page.getByRole('heading', { name: 'Проверьте изменения', exact: true })).toBeVisible();
    await page.getByRole('button', { name: publishButton }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Изменения опубликованы' })).toBeVisible();
    await expect(page).toHaveURL(/\/seller\/complaints$/);
    const updated = await pool.query<{ price: string }>('SELECT price_amount::text AS price FROM offers WHERE id=$1', [offer.id]);
    expect(Number(updated.rows[0]!.price)).toBe(1350);
    await complaint.getByTestId('complaint-fixed').click();
    await expect(complaint.getByTestId('complaint-send')).toBeVisible();
    await complaint.getByTestId('complaint-send').click();
    await expect(complaint.getByText(/Вы ответили: исправил карточку/)).toBeVisible();
    await expect(openCard).toBeVisible();
  }, buyerPhone);
});
