import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { showcaseCard } from './offer-editor-helpers';

// seller-removal-notify (S-REMOVAL-NOTIFY): after the operator removes cards the Seller sees the top task
// «Снято оператором · N» on «Моя витрина»; one card opens its removed-card screen, several turn on «Снятые · N».
// The removal succeeds while push delivery fails (best effort). 0 px overflow at 360 px and 320 px + 200 % (RU, KK);
// 2x screenshots for the PO. Operator phones are set in playwright.config.ts.

test.use({ deviceScaleFactor: 2 });

function phones(projectName: string) {
  const digit = projectName === 'mobile' ? '8' : '9';
  return { operator: `+77000997${digit}01`, seller: `+77000997${digit}02` };
}

async function withPool<T>(run: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

async function cleanup(list: string[]) {
  await withPool(async (pool) => {
    for (const phone of list) {
      const users = await pool.query('SELECT id FROM users WHERE phone_e164=$1', [phone]);
      for (const row of users.rows) {
        const bySeller = 'SELECT id FROM sellers WHERE owner_user_id=$1';
        await pool.query('DELETE FROM push_subscriptions WHERE user_id=$1', [row.id]);
        await pool.query(`DELETE FROM offer_card_removals WHERE seller_id IN (${bySeller}) OR removed_by_user_id=$1 OR restored_by_user_id=$1`, [row.id]);
        await pool.query('DELETE FROM operator_feed_marks WHERE user_id=$1', [row.id]);
        await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${bySeller}))`, [row.id]);
        await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${bySeller})`, [row.id]);
        await pool.query(`DELETE FROM offer_drafts WHERE seller_id IN (${bySeller})`, [row.id]);
        await pool.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${bySeller}))`, [row.id]);
        await pool.query(`DELETE FROM offers WHERE seller_id IN (${bySeller})`, [row.id]);
        await pool.query(`DELETE FROM locations WHERE seller_id IN (${bySeller})`, [row.id]);
        await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [row.id]);
        await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [row.id]);
      }
      await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
      await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
    }
  });
}

async function login(request: APIRequestContext, phone: string) {
  // Switching roles is a workflow prerequisite: only this isolated phone's previous request becomes eligible.
  await withPool((pool) => pool.query("UPDATE auth_otp_challenges SET created_at=created_at-interval '61 seconds' WHERE phone_e164=$1", [phone]));
  const requested = await (await request.post('/api/auth/otp/request', { data: { phone } })).json();
  expect((await request.post('/api/auth/otp/verify', { data: { challengeId: requested.challenge.id, code: requested.delivery.code } })).ok()).toBe(true);
}

// A Seller with one point, three published cards and one browser push device whose push service is unreachable.
async function prepareSeller(request: APIRequestContext, phone: string, titles: string[]) {
  await login(request, phone);
  const locationId = await withPool(async (pool) => {
    const user = await pool.query('SELECT id FROM users WHERE phone_e164=$1', [phone]);
    const seller = await pool.query('INSERT INTO sellers (owner_user_id, display_name) VALUES ($1,$2) RETURNING id', [user.rows[0].id, 'Снятие']);
    const location = await pool.query("INSERT INTO locations (seller_id,name,address_text,type,latitude,longitude) VALUES ($1,'Точка снятия','Алматы','shop',43.25,76.95) RETURNING id", [seller.rows[0].id]);
    await pool.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1,$2,'p256dh','auth')", [user.rows[0].id, `http://127.0.0.1:9/removal-notify/${phone}`]);
    return location.rows[0].id as string;
  });
  const cards: Record<string, string> = {};
  for (const title of titles) {
    const created = await request.post('/api/seller/cards/change-sets', {
      data: { productId: null, title, price: '3000', unit: { code: 'kg' }, pack: null, sellerComment: null, photoIds: [], points: [{ locationId }] },
    });
    expect(created.status()).toBe(201);
    const { changeSet } = await created.json();
    expect((await request.post(`/api/seller/change-sets/${changeSet.id}/confirm`)).ok()).toBe(true);
  }
  await withPool(async (pool) => {
    const rows = await pool.query('SELECT DISTINCT card_id, title FROM offers WHERE location_id=$1', [locationId]);
    for (const row of rows.rows) cards[row.title] = row.card_id;
  });
  return cards;
}

async function removeAsOperator(request: APIRequestContext, operator: string, cardId: string, reason: string) {
  await login(request, operator);
  const response = await request.post(`/api/operator/cards/${cardId}/removal`, { data: { reason, comment: null } });
  expect(response.status()).toBe(200);
}

async function subscriptions(phone: string) {
  return withPool(async (pool) => (await pool.query(
    'SELECT count(*)::int AS n FROM push_subscriptions p JOIN users u ON u.id=p.user_id WHERE u.phone_e164=$1', [phone],
  )).rows[0].n as number);
}

// 0 px horizontal overflow on the page, nothing clipped inside the task, a ≥ 44 px target.
async function taskFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const task = page.getByTestId('removal-task');
  const clipped = await task.evaluate((root) => [root, ...root.querySelectorAll('*')]
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      return element.scrollWidth > element.clientWidth + 1 || rect.right > window.innerWidth + 0.5;
    })
    .map((element) => `${element.tagName}.${element.className}`));
  expect(clipped).toEqual([]);
  const target = await page.getByTestId('removal-task-open').boundingBox();
  expect(Math.round(target!.height)).toBeGreaterThanOrEqual(44);
  expect(Math.round(target!.width)).toBeGreaterThanOrEqual(44);
}

// The shot starts at the task (the showcase keeps its scroll position between filters); `height` shows more of the list.
async function capture(page: Page, info: TestInfo, name: string, height?: number) {
  if (info.project.name !== 'mobile') return;
  const viewport = page.viewportSize()!;
  if (height) await page.setViewportSize({ width: viewport.width, height });
  await page.evaluate(() => document.fonts.ready);
  await page.getByTestId('removal-task').evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
  if (height) await page.setViewportSize(viewport);
}

async function setLocale(page: Page, locale: 'ru' | 'kk') {
  await page.context().addCookies([{ name: 'kaida_locale', value: locale, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }]);
}

test('removed cards raise the top task; one opens the card, several turn on «Снятые · N»', async ({ page }, testInfo) => {
  const tag = testInfo.project.name;
  const { operator, seller } = phones(tag);
  const titles = [`Курага ${tag}`, `Инжир ${tag}`, `Финики ${tag}`];
  try {
    await cleanup([seller, operator]);
    const cards = await prepareSeller(page.request, seller, titles);
    await page.setViewportSize({ width: 360, height: 800 });

    // No removed cards: no task, no «Снятые» tab.
    await page.goto('/seller');
    await expect(showcaseCard(page, titles[0]!)).toBeVisible();
    await expect(page.getByTestId('removal-task')).toHaveCount(0);
    await expect(page.getByTestId('showcase-tab-removed')).toHaveCount(0);

    // One removal: the push service is unreachable, the removal still succeeds and the device stays subscribed.
    await removeAsOperator(page.request, operator, cards[titles[0]!]!, 'photo_mismatch');
    expect(await subscriptions(seller)).toBe(1);
    await login(page.request, seller);
    await page.goto('/seller');
    const task = page.getByTestId('removal-task');
    await expect(task.getByTestId('removal-task-title')).toHaveText('Снято оператором · 1');
    await expect(task).toContainText(titles[0]!);
    await expect(task).toContainText('Карточка скрыта от покупателей — откройте, чтобы исправить и вернуть на витрину');
    await taskFits(page);
    await capture(page, testInfo, 'removal-banner-1-ru-360');
    await task.getByRole('button', { name: 'Открыть карточку' }).click();
    await expect(page).toHaveURL(new RegExp(`card=${cards[titles[0]!]}`));
    await expect(page.getByText('Фото не соответствует товару. Покупатели карточку не видят.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Исправить и опубликовать снова' })).toBeVisible();

    // Two removals (and a repeated one, which changes nothing): the task turns on the «Снятые · 2» filter.
    await removeAsOperator(page.request, operator, cards[titles[1]!]!, 'contacts_or_ads');
    await removeAsOperator(page.request, operator, cards[titles[0]!]!, 'other');
    await login(page.request, seller);
    await page.goto('/seller');
    await expect(task.getByTestId('removal-task-title')).toHaveText('Снято оператором · 2');
    await expect(task).toContainText('Карточки скрыты от покупателей');
    await task.getByRole('button', { name: 'Показать снятые · 2' }).click();
    await expect(page).toHaveURL(/tab=removed/);
    const removedTab = page.getByTestId('showcase-tab-removed');
    await expect(removedTab).toHaveText('Снятые · 2');
    await expect(removedTab).toHaveAttribute('aria-current', 'page');
    await expect(showcaseCard(page, titles[0]!)).toBeVisible();
    await expect(showcaseCard(page, titles[1]!)).toBeVisible();
    await expect(showcaseCard(page, titles[2]!)).toHaveCount(0);
    await taskFits(page);
    await capture(page, testInfo, 'removal-banner-2-filter-ru-360', 1400);
    await page.getByRole('link', { name: 'Все · 3' }).click();
    await expect(page).not.toHaveURL(/tab=removed/);
    await expect(showcaseCard(page, titles[2]!)).toBeVisible();
    await expect(showcaseCard(page, titles[0]!)).toBeVisible();

    // 320 px + 200 % text, RU.
    await page.setViewportSize({ width: 320, height: 800 });
    await page.addStyleTag({ content: 'html{font-size:200% !important}' });
    await taskFits(page);
    await capture(page, testInfo, 'removal-banner-ru-320-200pct');

    // KK: 360 px and 320 px + 200 %.
    await setLocale(page, 'kk');
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/seller');
    await expect(task.getByTestId('removal-task-title')).toHaveText('Оператор алып тастады · 2');
    await expect(page.getByTestId('showcase-tab-removed')).toHaveText('Алынғандар · 2');
    await taskFits(page);
    await capture(page, testInfo, 'removal-banner-kk-360');
    await page.setViewportSize({ width: 320, height: 800 });
    await page.addStyleTag({ content: 'html{font-size:200% !important}' });
    await taskFits(page);
  } finally {
    await setLocale(page, 'ru');
    await cleanup([seller, operator]);
  }
});
