import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { resultCard, search, setLocaleCookie } from './buyer-helpers';
import { fillOfferFields, offerEditor } from './offer-editor-helpers';

// B-MARKET-TEXT (docs/slices/market-text/SLICE_CONTRACT.md): the Seller describes the place inside a market on the
// point (directory market or «Другой рынок», pavilion, row, stall, landmark); the buyer reads only the market name on a
// compact result card (D-3 = B) and the full place on B08, /points/[id] and /sellers/[id]; RU and KK.

const ZELENYY = '6d6b7400-0041-4000-8000-000000000001';

function phoneFor(projectName: string, slot: 'flow' | 'card') {
  return { mobile: { flow: '+77000041011', card: '+77000041013' }, desktop: { flow: '+77000041012', card: '+77000041014' } }[projectName as 'mobile' | 'desktop'][slot];
}

async function withPool<T>(run: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

async function cleanup(phone: string) {
  await withPool(async (pool) => {
    const users = await pool.query('SELECT id FROM users WHERE phone_e164=$1', [phone]);
    for (const row of users.rows) {
      await pool.query('DELETE FROM seller_change_items WHERE change_set_id IN (SELECT cs.id FROM seller_change_sets cs JOIN sellers s ON s.id=cs.seller_id WHERE s.owner_user_id=$1)', [row.id]);
      await pool.query('DELETE FROM seller_change_sets WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [row.id]);
      await pool.query('DELETE FROM offer_drafts WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [row.id]);
      await pool.query('DELETE FROM offers WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [row.id]);
      await pool.query('DELETE FROM locations WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [row.id]);
      await pool.query('DELETE FROM seller_verified_phones WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [row.id]);
      await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [row.id]);
      await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [row.id]);
    }
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
  });
}

async function authenticate(page: Page, phone: string) {
  const requested = await page.request.post('/api/auth/otp/request', { data: { phone } });
  expect(requested.status()).toBe(201);
  const body = await requested.json() as { challenge: { id: string }; delivery: { code: string } };
  const verified = await page.request.post('/api/auth/otp/verify', { data: { challengeId: body.challenge.id, code: body.delivery.code } });
  expect(verified.status()).toBe(200);
}

function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' || /hydrat/i.test(message.text())) problems.push(`${message.type()}: ${message.text()}`);
  });
  return problems;
}

// 360 px and 320 px + 200 %: no horizontal overflow and no clipped market line.
async function expectNoOverflow(page: Page, selectors: string[]) {
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const zoom = width === 320 ? await page.addStyleTag({ content: 'html { font-size: 32px !important; }' }) : null;
    const issues = await page.evaluate((list) => {
      const found: string[] = [];
      if (document.documentElement.scrollWidth > window.innerWidth + 1) found.push(`page ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
      for (const selector of list) {
        for (const element of document.querySelectorAll(selector)) {
          // a visually hidden label (.vh) is 1 px wide on purpose
          if (element.classList.contains('vh')) continue;
          const rect = element.getBoundingClientRect();
          if (rect.width === 0) continue;
          if (rect.right > window.innerWidth + 1) found.push(`${selector} right ${rect.right}`);
          if (element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflowX !== 'visible') found.push(`${selector} clipped: "${element.textContent?.trim().slice(0, 40)}" ${element.scrollWidth}>${element.clientWidth} ${getComputedStyle(element).overflowX}`);
        }
      }
      return found;
    }, selectors);
    expect(issues, `${width}px`).toEqual([]);
    if (zoom) await zoom.evaluate((element) => element.parentNode?.removeChild(element));
  }
  await page.setViewportSize({ width: 360, height: 800 });
}

test('a market point with a directory market reaches every buyer surface: market name only on the card, the full place on detail screens', async ({ page, context }, testInfo) => {
  const phone = phoneFor(testInfo.project.name, 'flow');
  const project = testInfo.project.name;
  const pointName = `Мясо у Айгуль ${project}`;
  const product = `Маркеттекст баранина ${project}`;
  await cleanup(phone);
  const problems = watchConsole(page);
  try {
    await authenticate(page, phone);

    // Seller (ru): the first point is a market point at «Зелёный базар».
    await page.goto('/seller/points');
    await expect(page.getByRole('heading', { name: 'Новая торговая точка', level: 1 })).toBeVisible();
    await page.getByLabel('Имя', { exact: true }).fill(`Айгуль ${project}`);
    await page.getByRole('textbox', { name: 'Название для покупателей', exact: true }).fill(pointName);
    await page.getByLabel('Тип торговой точки').selectOption('shop');
    await expect(page.getByTestId('market-location-fields')).toHaveCount(0);
    await page.getByLabel('Тип торговой точки').selectOption('market');
    const fields = page.getByTestId('market-location-fields');
    await expect(fields).toBeVisible();
    await expect(fields).toContainText('Расположение на рынке');
    await expect(fields).toContainText('необязательно');
    await page.getByRole('combobox', { name: 'Рынок', exact: true }).selectOption({ label: 'Зелёный базар' });
    // the empty address takes the market's address hint and stays editable
    await expect(page.getByRole('textbox', { name: 'Адрес', exact: true })).toHaveValue('Алматы, ул. Жибек Жолы, 53');
    await page.getByRole('textbox', { name: 'Павильон / сектор', exact: true }).fill('2');
    await page.getByRole('textbox', { name: 'Ряд', exact: true }).fill('4');
    await page.getByRole('textbox', { name: 'Место / бутик', exact: true }).fill('15');
    await page.getByRole('textbox', { name: 'Ориентир', exact: true }).fill('Вход с ул. Зенкова');
    await expectNoOverflow(page, ['form.body label', 'form.body .hint', '[data-testid="market-location-fields"] .ts']);
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(page.getByRole('button', { name: `Изменить торговую точку ${pointName}` })).toBeVisible();

    const seller = (await (await page.request.get('/api/seller/me')).json()).seller as { id: string; locations: Array<{ id: string; name: string; market?: unknown }> };
    const point = seller.locations.find((location) => location.name === pointName)!;
    expect(point.market).toEqual({ marketId: ZELENYY, customName: null, pavilion: '2', row: '4', stall: '15', landmark: 'Вход с ул. Зенкова' });
    await expect(page.getByTestId(`point-market-line-${point.id}`)).toHaveText('Зелёный базар · пав. 2, ряд 4, место 15');
    await expect(page.getByTestId(`point-landmark-line-${point.id}`)).toHaveText('Ориентир: Вход с ул. Зенкова');

    // A second point: a pavilion at «Другой рынок» (D-1 = A, D-2 = A).
    await page.getByRole('button', { name: 'Добавить торговую точку' }).click();
    await page.getByRole('textbox', { name: 'Название для покупателей', exact: true }).fill(`Сухофрукты ${project}`);
    await page.getByLabel('Тип торговой точки').selectOption('pavilion');
    await page.getByRole('combobox', { name: 'Рынок', exact: true }).selectOption({ label: 'Другой рынок' });
    await page.getByRole('textbox', { name: 'Название рынка', exact: true }).fill('Рынок Шыгыс');
    await page.getByRole('textbox', { name: 'Ряд', exact: true }).fill('7');
    await page.getByRole('textbox', { name: 'Адрес', exact: true }).fill('Алматы, Восточный рынок');
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(page.getByRole('button', { name: `Изменить торговую точку Сухофрукты ${project}` })).toBeVisible();
    const custom = ((await (await page.request.get('/api/seller/me')).json()).seller.locations as Array<{ id: string; name: string }>).find((location) => location.name === `Сухофрукты ${project}`)!;
    await expect(page.getByTestId(`point-market-line-${custom.id}`)).toHaveText('Рынок Шыгыс · ряд 7');

    // The card itself is published elsewhere (out of scope here): the Offer is written directly for this point.
    await withPool(async (pool) => {
      await pool.query('UPDATE locations SET latitude=43.2617, longitude=76.9537 WHERE id=$1', [point.id]);
      await pool.query(
        `INSERT INTO offers (id, card_id, title, title_search, seller_id, location_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
         VALUES ($1,$2,$3,$4,$5,$6,'3200','KZT','kg','active',now() - interval '5 minutes')`,
        [randomUUID(), randomUUID(), product, product.toLocaleLowerCase('ru'), seller.id, point.id],
      );
    });

    // Buyer (ru): the compact card names the market only (D-3 = B).
    await page.goto('/');
    await search(page, product);
    const card = resultCard(page, product);
    await expect(card.getByTestId('card-market')).toHaveText('· Зелёный базар');
    await expect(card).not.toContainText('пав. 2');
    await expect(card).not.toContainText('место 15');
    await expect(card).not.toContainText('Ориентир');
    // the address line keeps its existing single-line ellipsis; the point line with the market name must not clip
    await expectNoOverflow(page, ['[data-testid="card-point"]', '[data-testid="card-market"]']);

    // B08: the full place and the landmark on its own line.
    await card.getByRole('link', { name: product, exact: true }).click();
    await expect(page).toHaveURL(/\/offers\//);
    const offerUrl = new URL(page.url()).pathname;
    await expect(page.getByTestId('offer-market-location')).toHaveText('Зелёный базар · пав. 2, ряд 4, место 15');
    await expect(page.getByTestId('offer-market-landmark')).toHaveText('Ориентир: Вход с ул. Зенкова');
    await expect(page.getByTestId('offer-market-location')).toHaveCSS('font-size', '14px');
    await expect(page.getByTestId('offer-market-location')).toHaveCSS('line-height', '20px');
    await expectNoOverflow(page, ['[data-testid="offer-market-location"]', '[data-testid="offer-market-landmark"]']);

    // /points/[id] and /sellers/[id]
    await page.goto(`/points/${point.id}`);
    await expect(page.getByTestId('point-storefront-market')).toHaveText('Зелёный базар · пав. 2, ряд 4, место 15');
    await expect(page.getByTestId('point-storefront-market-landmark')).toHaveText('Ориентир: Вход с ул. Зенкова');
    await expectNoOverflow(page, ['[data-testid="point-storefront-market"]', '[data-testid="point-storefront-market-landmark"]']);
    await page.goto(`/sellers/${seller.id}`);
    await expect(page.getByTestId('seller-point-market')).toHaveText('Зелёный базар · пав. 2, ряд 4, место 15');
    await expectNoOverflow(page, ['[data-testid="seller-point-market"]', '[data-testid="seller-point-market-landmark"]']);

    // Editing the point (not the card) moves the stall on B08 at once.
    await page.goto('/seller/points');
    await page.getByRole('button', { name: `Изменить торговую точку ${pointName}` }).click();
    await expect(page.getByRole('combobox', { name: 'Рынок', exact: true })).toHaveValue(ZELENYY);
    await page.getByRole('textbox', { name: 'Место / бутик', exact: true }).fill('18');
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(page.getByText('Торговая точка сохранена.', { exact: true })).toBeVisible();
    await page.goto(offerUrl);
    await expect(page.getByTestId('offer-market-location')).toHaveText('Зелёный базар · пав. 2, ряд 4, место 18');

    // Kazakh: the directory name and the labels switch.
    await setLocaleCookie(context, 'kk');
    await page.goto(offerUrl);
    await expect(page.getByTestId('offer-market-location')).toHaveText('Көк базар · пав. 2, қатар 4, орын 18');
    await expect(page.getByTestId('offer-market-landmark')).toHaveText('Бағдар: Вход с ул. Зенкова');
    await expectNoOverflow(page, ['[data-testid="offer-market-location"]', '[data-testid="offer-market-landmark"]']);
    await page.goto(`/?q=${encodeURIComponent(product)}`);
    await expect(resultCard(page, product).getByTestId('card-market')).toHaveText('· Көк базар');
    await page.goto(`/points/${point.id}`);
    await expect(page.getByTestId('point-storefront-market')).toHaveText('Көк базар · пав. 2, қатар 4, орын 18');
    await page.goto('/seller/points');
    await expect(page.getByTestId(`point-market-line-${point.id}`)).toHaveText('Көк базар · пав. 2, қатар 4, орын 18');
    await setLocaleCookie(context, 'ru');

    // A market point switched to a shop keeps no market data, and its card looks as before.
    await page.goto('/seller/points');
    await page.getByRole('button', { name: `Изменить торговую точку ${pointName}` }).click();
    await page.getByLabel('Тип торговой точки').selectOption('shop');
    await expect(page.getByTestId('market-location-fields')).toHaveCount(0);
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(page.getByText('Торговая точка сохранена.', { exact: true })).toBeVisible();
    await expect(page.getByTestId(`point-market-line-${point.id}`)).toHaveCount(0);
    await page.goto(offerUrl);
    await expect(page.getByTestId('offer-address')).toHaveText('Алматы, ул. Жибек Жолы, 53');
    await expect(page.getByTestId('offer-market-location')).toHaveCount(0);

    expect(problems).toEqual([]);
  } finally {
    await cleanup(phone);
  }
});

test('the card editor\'s quick point uses the same optional market fields', async ({ page }, testInfo) => {
  const phone = phoneFor(testInfo.project.name, 'card');
  await cleanup(phone);
  const problems = watchConsole(page);
  try {
    await authenticate(page, phone);
    await page.goto('/seller');
    await page.getByRole('button', { name: 'Добавить или обновить товары' }).click();
    await page.getByRole('button', { name: /^Заполнить вручную/ }).click();
    const editor = offerEditor(page);
    await fillOfferFields(page, { product: 'Курага', price: '2500', unit: 'kg' });
    await editor.getByRole('button', { name: /^Добавить торговую точку/ }).click();
    await page.getByRole('textbox', { name: 'Название для покупателей', exact: true }).fill(`Курага ${testInfo.project.name}`);
    await page.getByRole('combobox', { name: 'Тип', exact: true }).selectOption('pavilion');
    await page.getByRole('combobox', { name: 'Рынок', exact: true }).selectOption({ label: 'Зелёный базар' });
    await expect(page.getByRole('textbox', { name: 'Где находится точка', exact: true })).toHaveValue('Алматы, ул. Жибек Жолы, 53');
    await page.getByRole('textbox', { name: 'Павильон / сектор', exact: true }).fill('Павильон 3');
    await page.getByRole('textbox', { name: 'Место / бутик', exact: true }).fill('Бутик 12');
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(editor.getByRole('textbox', { name: 'Цена', exact: true })).toHaveValue('2500');

    const me = await page.request.get('/api/seller/me');
    expect((await me.json()).seller.locations[0]).toMatchObject({
      type: 'pavilion', addressText: 'Алматы, ул. Жибек Жолы, 53', geo: null,
      market: { marketId: ZELENYY, customName: null, pavilion: 'Павильон 3', row: null, stall: 'Бутик 12', landmark: null },
    });
    expect(problems).toEqual([]);
  } finally {
    await cleanup(phone);
  }
});
