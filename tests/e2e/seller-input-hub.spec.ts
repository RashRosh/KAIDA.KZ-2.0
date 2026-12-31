import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { fillOfferFields, offerEditor, publishButton } from './offer-editor-helpers';

const entryLabel = 'Добавить товар';
const choiceLabel = 'Добавить товар';
const pointName = 'Точка выбора способа';
const singleMethodOrigin = 'http://127.0.0.1:3101';

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Mobile RU acceptance');
  await page.setViewportSize({ width: 360, height: 800 });
});

async function withSeller(page: Page, phone: string, run: (pointId: string, pool: Pool) => Promise<void>, origin = '') {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const seller = 'SELECT id FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164=$1)';
  async function cleanup() {
    await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${seller}))`, [phone]);
    await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM offers WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM locations WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM sellers WHERE id IN (${seller})`, [phone]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1)', [phone]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
  }
  try {
    await cleanup();
    const requested = await page.request.post(`${origin}/api/auth/otp/request`, { data: { phone } });
    expect(requested.status()).toBe(201);
    const { challenge, delivery } = await requested.json() as { challenge: { id: string }; delivery: { code: string } };
    const verified = await page.request.post(`${origin}/api/auth/otp/verify`, { data: { challengeId: challenge.id, code: delivery.code } });
    expect(verified.ok()).toBe(true);
    const { rows: [owner] } = await pool.query(
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'Витрина выбора способа' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    const { rows: [point] } = await pool.query(
      "INSERT INTO locations (seller_id,name,address_text,type,latitude,longitude) VALUES ($1,$2,'Алматы','shop',43.25,76.95) RETURNING id",
      [owner.id, pointName],
    );
    await run(point.id, pool);
  } finally {
    try {
      await cleanup();
    } finally {
      await pool.end();
    }
  }
}

async function captureLayout(page: Page, surface: Locator, info: TestInfo, name: string) {
  await expect(surface).toBeVisible();
  const capture = async (suffix: string) => {
    const layout = await surface.evaluate((root) => {
      const documentWidth = document.documentElement.clientWidth;
      const elements = [root, ...root.querySelectorAll('button, a, h1, h2, p, span')];
      return {
        documentFits: document.documentElement.scrollWidth <= documentWidth + 1,
        overflow: elements.filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && (rect.right > documentWidth + 1 || element.scrollWidth > element.clientWidth + 1);
        }).map((element) => element.textContent?.trim()),
        smallTargets: [...root.querySelectorAll('button, a')].filter((element) => {
          const { width, height } = element.getBoundingClientRect();
          return width < 43.9 || height < 43.9;
        }).map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim()),
      };
    });
    expect(layout).toEqual({ documentFits: true, overflow: [], smallTargets: [] });
    await page.screenshot({ path: info.outputPath(`${name}-${suffix}.png`), animations: 'disabled' });
  };
  await page.evaluate(() => document.fonts.ready);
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

test('3100 offers two equal input methods in fixed stable order with visible sheet heading across entry points', async ({ page }, info) => {
  await withSeller(page, '+77000995001', async (pointId) => {
    await page.goto('/seller');
    const entry = page.getByRole('button', { name: entryLabel, exact: true });
    await expect(entry).toHaveAttribute('aria-haspopup', 'dialog');
    await entry.click();
    const sheet = page.getByRole('dialog', { name: choiceLabel, exact: true });
    await expect(sheet.getByRole('heading', { name: choiceLabel, exact: true })).toBeVisible();
    const methods = sheet.getByTestId(/^source-(text|manual)-input$/);
    await expect(methods).toHaveCount(2);
    await expect(sheet.getByRole('button')).toHaveCount(3);
    await expect(methods.first()).toHaveAttribute('data-testid', 'source-manual-input');
    await expect(methods.first()).toBeFocused();
    await expect(sheet.locator('button:disabled, [aria-disabled="true"]')).toHaveCount(0);
    await expect(sheet.getByRole('status')).toHaveCount(0);
    await expect(sheet.getByRole('separator')).toHaveCount(0);
    await expect(sheet.getByText('С помощью ASTAP AI', { exact: true })).toHaveCount(0);
    await expect(sheet.getByTestId('source-manual-input')).toBeEnabled();
    await expect(sheet.getByTestId('source-text-input')).toBeEnabled();
    await sheet.getByTestId('source-text-input').click();
    await expect(page).toHaveURL(/\/seller\/text-input$/);

    // UI-15-01: method order stays fixed (no reshuffling or «Ваш прошлый выбор» badge)
    await page.goto('/seller');
    await entry.click();
    await expect(methods.first()).toHaveAttribute('data-testid', 'source-manual-input');
    await expect(methods.first()).toBeFocused();
    await expect(sheet.getByTestId('source-last-choice')).toHaveCount(0);
    await captureLayout(page, sheet, info, 'showcase-input');

    await page.goto('/seller/points');
    await page.getByTestId(`add-products-${pointId}`).click();
    const pointSheet = page.getByTestId('add-products-sheet');
    const pointMethods = pointSheet.getByTestId(/^add-products-(text|manual)$/);
    await expect(pointMethods).toHaveCount(2);
    await expect(pointMethods.first()).toHaveAttribute('data-testid', 'add-products-manual');
    await expect(pointMethods.first()).toBeFocused();
    await expect(pointSheet.getByTestId('source-last-choice')).toHaveCount(0);
    await captureLayout(page, page.getByRole('dialog'), info, 'point-input');
    await pointSheet.getByRole('button', { name: 'Готово, добавлю позже', exact: true }).click();
    await expect(pointSheet).toHaveCount(0);
  });
});

test('3100 continues adding cards from the showcase and from a point after publication', async ({ page }, info) => {
  test.setTimeout(90_000);
  await withSeller(page, '+77000995002', async (pointId) => {
    await page.clock.install();
    const pointPath = `/seller/points/${pointId}/products`;
    const banner = page.getByTestId('published-banner');
    const preview = banner.getByRole('button', { name: 'Как видят покупатели', exact: true });
    const addMore = banner.getByRole('button', { name: 'Добавить ещё', exact: true });
    const close = banner.getByRole('button', { name: 'Закрыть', exact: true });

    async function publish(product: string, returnPath: string) {
      await fillOfferFields(page, { product, price: '2680', unit: 'kg' });
      await offerEditor(page).getByRole('button', { name: 'Проверить карточку', exact: true }).click();
      await expect(page).toHaveURL(/\/seller\/change-sets\/[^?]+/);
      await page.getByRole('button', { name: publishButton }).click();
      await expect(banner).toContainText('Карточка уже видна покупателям');
      await expect(page).toHaveURL(new URL(returnPath, page.url()).href);
      await expect(preview).toBeVisible();
    }

    await page.goto('/seller');
    await page.getByRole('button', { name: entryLabel, exact: true }).click();
    await page.getByTestId('source-manual-input').click();
    await publish('Курага из витрины', '/seller');
    await page.clock.fastForward(4_200);
    await expect(banner).toBeVisible();
    await captureLayout(page, banner, info, 'showcase-published');
    await addMore.click();
    await expect(page).toHaveURL(/\/seller\?new=1$/);
    await expect(offerEditor(page)).toBeVisible();
    await expect(banner).toHaveCount(0);

    await page.goto(pointPath);
    await page.getByTestId('point-products-add').click();
    await page.getByTestId('add-products-manual').click();
    await expect(page).toHaveURL((url) => url.searchParams.get('at') === pointId && url.searchParams.get('back') === pointPath);
    await publish('Изюм из точки', pointPath);
    await captureLayout(page, banner, info, 'point-published');
    await addMore.click();
    await expect(page).toHaveURL((url) => url.pathname === '/seller'
      && url.searchParams.get('new') === '1'
      && url.searchParams.get('at') === pointId
      && url.searchParams.get('back') === pointPath);
    await expect(banner).toHaveCount(0);
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(new URL(pointPath, page.url()).href);
    await expect(banner).toHaveCount(0);

    await page.getByTestId('point-products-add').click();
    await page.getByTestId('add-products-manual').click();
    await publish('Чернослив из точки', pointPath);
    await preview.click();
    await expect(page).toHaveURL((url) => url.pathname.startsWith('/offers/')
      && url.searchParams.get('preview') === '1'
      && url.searchParams.get('return') === pointPath);
    await expect(page.getByRole('note').getByRole('link', { name: 'Вернуться к карточке' })).toHaveAttribute('href', pointPath);
    await page.getByRole('note').getByRole('link', { name: 'Вернуться к карточке' }).click();
    await expect(page).toHaveURL(new URL(pointPath, page.url()).href);
    await expect(banner).toHaveCount(0);

    await page.getByTestId('point-products-add').click();
    await page.getByTestId('add-products-manual').click();
    await publish('Финики из точки', pointPath);
    await close.click();
    await expect(banner).toHaveCount(0);
  });
});

test('3100 returns to the actuality list on Back and after confirming an edit', async ({ page }, info) => {
  await withSeller(page, '+77000995003', async (pointId, pool) => {
    const title = 'Товар на проверку';
    await pool.query(
      `INSERT INTO offers (seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
       SELECT seller_id,id,'active',now() - interval '4 days',$2,lower($2),gen_random_uuid(),1000,'KZT','kg'
       FROM locations WHERE id=$1`,
      [pointId, title],
    );
    const actuality = '/seller?actuality=1';
    await page.goto(actuality);
    const edit = page.getByRole('button', { name: `Изменить: ${title}`, exact: true });
    await edit.click();
    await expect(page).toHaveURL((url) => url.searchParams.has('edit') && url.searchParams.get('back') === actuality);
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(new URL(actuality, page.url()).href);
    await expect(edit).toBeVisible();

    await edit.click();
    await fillOfferFields(page, { price: '1850' });
    await offerEditor(page).getByRole('button', { name: 'Проверить и сохранить', exact: true }).click();
    await expect(page).toHaveURL(/\/seller\/change-sets\/[^?]+/);
    await page.getByRole('button', { name: publishButton }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Изменения опубликованы' })).toBeVisible();
    await expect(page).toHaveURL(new URL(actuality, page.url()).href);
    await expect(page.getByRole('heading', { name: 'Всё актуально', exact: true })).toBeVisible();
    await captureLayout(page, page.getByRole('main'), info, 'actuality-return');
  });
});

test('3101 opens SourceSheet (manual + batch) on showcase and opens the only input method directly on both point screens', async ({ page }) => {
  await withSeller(page, '+77000995004', async (pointId) => {
    const pointPath = `/seller/points/${pointId}/products`;

    // PH5b (pilot-seller-batch-access): on showcase with AI text off, manual + non-AI batch are both available.
    await page.goto(`${singleMethodOrigin}/seller`);
    const showcaseCta = page.getByRole('button', { name: entryLabel, exact: true });
    await expect(showcaseCta).toBeVisible();
    expect(await showcaseCta.getAttribute('aria-haspopup')).toBe('dialog');
    await showcaseCta.click();
    const sheet = page.getByRole('dialog', { name: choiceLabel });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('source-manual-input')).toBeVisible();
    await expect(sheet.getByTestId('source-batch-input')).toBeVisible();
    await expect(sheet.getByTestId('source-text-input')).toHaveCount(0);
    await sheet.getByTestId('source-manual-input').click();
    await expect(page).toHaveURL((url) => url.pathname === '/seller'
      && url.searchParams.get('new') === '1'
      && url.searchParams.get('at') === null
      && url.searchParams.get('back') === null);
    await expect(offerEditor(page)).toBeVisible();

    // Point-level screens keep a single method and open directly without AddProductsSheet.
    for (const { entryPath, target, back } of [
      { entryPath: '/seller/points', target: page.getByTestId(`add-products-${pointId}`), back: '/seller/points' },
      { entryPath: pointPath, target: page.getByTestId('point-products-add'), back: pointPath },
    ]) {
      await page.goto(singleMethodOrigin + entryPath);
      await expect(target).toBeVisible();
      expect(await target.getAttribute('aria-haspopup')).toBeNull();
      await target.click();
      await expect(page).toHaveURL((url) => url.pathname === '/seller'
        && url.searchParams.get('new') === '1'
        && url.searchParams.get('at') === pointId
        && url.searchParams.get('back') === back);
      await expect(offerEditor(page)).toBeVisible();
      await expect(page.getByRole('dialog', { name: choiceLabel })).toHaveCount(0);
      await expect(page.getByTestId('add-products-sheet')).toHaveCount(0);
    }
  }, singleMethodOrigin);
});
