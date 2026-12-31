import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';

// PH5b (pilot-seller-batch-access): non-AI batch creation (/seller/batch) in SourceSheet on /seller while AI text is off.
const PILOT_OFF_ORIGIN = 'http://127.0.0.1:3101';
const AI_FAKE_ORIGIN = 'http://127.0.0.1:3100';
const ENTRY_LABEL = 'Добавить товар';
const SHEET_TITLE = 'Добавить товар';

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'PH5b UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

async function withSeller(
  page: Page,
  phone: string,
  origin: string,
  run: (ctx: { pool: Pool; sellerId: string; pointId: string }) => Promise<void>,
) {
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
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'Пилотный продавец PH5b' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    const { rows: [point] } = await pool.query(
      "INSERT INTO locations (seller_id,name,address_text,type,latitude,longitude) VALUES ($1,'Точка PH5b','Алматы, Абая 10','shop',43.25,76.95) RETURNING id",
      [owner.id],
    );
    await run({ pool, sellerId: owner.id as string, pointId: point.id as string });
  } finally {
    try {
      await cleanup();
    } finally {
      await pool.end();
    }
  }
}

async function assertMobileAndEnlargedLayout(page: Page, surface: Locator, info: TestInfo, name: string) {
  await expect(surface).toBeVisible();
  const check = async (suffix: string) => {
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
  await check('360');
  await page.setViewportSize({ width: 320, height: 800 });
  const enlarged = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  try {
    await check('320-200pct');
  } finally {
    await enlarged.evaluate((node) => { node.parentNode?.removeChild(node); });
    await page.setViewportSize({ width: 360, height: 800 });
  }
}

test('PH5b: pilot mode (AI text off) exposes non-AI batch creation in SourceSheet with stable order, splits price-list onto showcase, guards Back, and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await withSeller(page, '+77000998401', PILOT_OFF_ORIGIN, async ({ pool, sellerId, pointId }) => {
    // AC1 & AC6: empty showcase (0 offers) in pilot mode opens SourceSheet with manual + batch (no AI text)
    await page.goto(`${PILOT_OFF_ORIGIN}/seller`);
    await page.getByRole('button', { name: ENTRY_LABEL, exact: true }).click();
    const sheet = page.getByRole('dialog', { name: SHEET_TITLE });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('source-manual-input')).toBeVisible();
    await expect(sheet.getByTestId('source-batch-input')).toBeVisible();
    await expect(sheet.getByTestId('source-batch-input')).toContainText('Несколько товаров');
    await expect(sheet.getByTestId('source-batch-input')).toContainText('Несколько новых карточек за один раз');
    await expect(sheet.getByTestId('source-text-input')).toHaveCount(0);
    await expect(sheet.getByTestId('source-price-list')).toHaveCount(0);

    for (const id of ['source-manual-input', 'source-batch-input']) {
      const h = await sheet.getByTestId(id).evaluate((el) => el.getBoundingClientRect().height);
      expect(Math.round(h)).toBeGreaterThanOrEqual(52);
    }
    await assertMobileAndEnlargedLayout(page, sheet, info, 'ph5b-source-sheet');

    // AC2: selecting batch navigates to /seller/batch?back=%2Fseller; Back returns to /seller; order stays stable (UI-15-01)
    await sheet.getByTestId('source-batch-input').click();
    await expect(page).toHaveURL(`${PILOT_OFF_ORIGIN}/seller/batch?back=%2Fseller`);
    await expect(page.getByRole('heading', { name: 'Добавить списком', exact: true })).toBeVisible();
    await assertMobileAndEnlargedLayout(page, page.locator('header.bar'), info, 'ph5b-batch-bar');
    await page.getByRole('button', { name: 'Назад' }).click();
    await expect(page).toHaveURL(`${PILOT_OFF_ORIGIN}/seller`);

    await page.getByRole('button', { name: ENTRY_LABEL, exact: true }).click();
    const reopened = page.getByRole('dialog', { name: SHEET_TITLE });
    const methods = reopened.locator('button[data-testid^="source-"]');
    await expect(methods.first()).toHaveAttribute('data-testid', 'source-manual-input');
    await expect(reopened.getByTestId('source-last-choice')).toHaveCount(0);

    // AC1 with existing editable offer: filled showcase moves «Цены» and «Добавить» into 5-item Nav while SourceSheet stays creation-only
    await pool.query(
      `INSERT INTO offers (seller_id, location_id, title, title_search, card_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
       VALUES ($1, $2, 'Пилотный товар PH5b', lower('Пилотный товар PH5b'), gen_random_uuid(), 1200, 'KZT', 'kg', 'active', now())`,
      [sellerId, pointId],
    );
    await page.goto(`${PILOT_OFF_ORIGIN}/seller`);
    await expect(page.getByTestId('showcase-add-cta')).toHaveCount(0);
    await expect(page.getByTestId('showcase-price-list-cta')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Разделы кабинета' }).getByRole('link', { name: 'Цены', exact: true })).toHaveAttribute('href', '/seller/price-list');
    await page.getByTestId('nav-add-product').click();
    const withOfferSheet = page.getByRole('dialog', { name: SHEET_TITLE });
    await expect(withOfferSheet.getByTestId('source-batch-input')).toBeVisible();
    await expect(withOfferSheet.getByTestId('source-manual-input')).toBeVisible();
    await expect(withOfferSheet.getByTestId('source-price-list')).toHaveCount(0);
    await expect(withOfferSheet.getByTestId('source-text-input')).toHaveCount(0);

    // AC3: open-redirect guard on /seller/batch?back=https://evil.example
    await page.goto(`${PILOT_OFF_ORIGIN}/seller/batch?back=${encodeURIComponent('https://evil.example/phish')}`);
    await expect(page.getByRole('heading', { name: 'Добавить списком', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Назад' }).click();
    await expect(page).toHaveURL(`${PILOT_OFF_ORIGIN}/seller`);

    // AC5: /seller/more still has zero occurrences of «Добавить списком» (PO decision 3A preserved)
    await page.goto(`${PILOT_OFF_ORIGIN}/seller/more`);
    await expect(page.getByText('Добавить списком', { exact: true })).toHaveCount(0);
  });
});

test('PH5b: when AI text input is enabled (port 3100), SourceSheet hides duplicate batch option', async ({ page }) => {
  await withSeller(page, '+77000998402', AI_FAKE_ORIGIN, async () => {
    await page.goto(`${AI_FAKE_ORIGIN}/seller`);
    await page.getByRole('button', { name: ENTRY_LABEL, exact: true }).click();
    const sheet = page.getByRole('dialog', { name: SHEET_TITLE });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('source-manual-input')).toBeVisible();
    await expect(sheet.getByTestId('source-text-input')).toBeVisible();
    await expect(sheet.getByTestId('source-batch-input')).toHaveCount(0);
  });
});
