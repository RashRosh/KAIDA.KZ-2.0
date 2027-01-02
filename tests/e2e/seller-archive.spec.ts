import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { testDatabaseUrl } from '../integration/database';
import { setLocaleCookie } from './buyer-helpers';
import { showcaseCard } from './offer-editor-helpers';

// seller-archive §12/§14 (E2E, production build): «Ещё» → «Архив · 2» with the archive date and the days left; the
// review shows the price and points; «Восстановить на витрину» returns a card to buyers; «Удалить» with the confirmation
// deletes only the archived point (the switched-off one stays); `/seller?tab=archive` redirects; a removed card is never in
// the archive; RU and KK; 360 px and 320 px + 200 % without horizontal overflow; no console or hydration errors.

function watchPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' || /hydrat|did not match|server rendered/i.test(text)) errors.push(`console.${message.type()}: ${text}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function withPool<T>(run: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

function identity(project: string, slot: number) {
  const p = project === 'mobile' ? 1 : 2;
  const uuid = (kind: number, n = 0) => `c9430e2e-${kind}00${p}-4000-8000-0000000${String(slot).padStart(2, '0')}${String(n).padStart(3, '0')}`;
  const tag = `${project === 'mobile' ? 'моб' : 'деск'}${slot}`;
  return {
    userId: uuid(0), sellerId: uuid(1), pointA: uuid(2, 1), pointB: uuid(2, 2), operatorId: uuid(4),
    // fifteen: one point, 15 days without confirmation; fortyTwo: point A 42 days, point B switched off; removed: by the operator.
    fifteen: uuid(3, 1), fortyTwoA: uuid(3, 2), fortyTwoB: uuid(3, 3), removed: uuid(3, 4),
    phone: `+7700943${p}0${String(slot).padStart(2, '0')}`,
    operatorPhone: `+7700943${p}9${String(slot).padStart(2, '0')}`,
    token: `seller-archive-e2e-${project}-${slot}`,
    names: { fifteen: `Архивная айва ${tag}`, fortyTwo: `Архивная хурма ${tag}`, removed: `Архивный гранат ${tag}` },
    points: { a: `Архив-точка А ${tag}`, b: `Архив-точка Б ${tag}` },
  };
}
type Identity = ReturnType<typeof identity>;

async function cleanup(who: Identity) {
  await withPool(async (pool) => {
    await pool.query('DELETE FROM offer_card_removals WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id=$1)', [who.sellerId]);
    await pool.query('DELETE FROM seller_change_sets WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM offers WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM locations WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM sellers WHERE id=$1', [who.sellerId]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [who.userId]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [[who.userId, who.operatorId], [who.phone, who.operatorPhone]]);
  });
}

async function seed(page: Page, who: Identity, baseURL: string) {
  await cleanup(who);
  await withPool(async (pool) => {
    await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,now()),($3,$4,now())', [who.userId, who.phone, who.operatorId, who.operatorPhone]);
    await pool.query("INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1,$2,$3,now(),now() + interval '1 day')", [randomUUID(), who.userId, digestSessionToken(who.token)]);
    await pool.query("INSERT INTO sellers (id, display_name, owner_user_id) VALUES ($1,'Архивный продавец',$2)", [who.sellerId, who.userId]);
    await pool.query(`INSERT INTO locations (id, seller_id, name, address_text, type, latitude, longitude, opening_hours_needs_review)
      VALUES ($1,$3,$4,'Алматы, ул. Абая, 10','shop',43.25,76.95,false),($2,$3,$5,'Алматы, ул. Абая, 12','shop',43.25,76.95,false)`,
    [who.pointA, who.pointB, who.sellerId, who.points.a, who.points.b]);
    const offer = (id: string, card: string, location: string, title: string, status: string, days: number) => pool.query(
      `INSERT INTO offers (id, seller_id, location_id, status, last_confirmed_at, title, title_search, card_id, price_amount, price_currency, price_unit_code, created_at, updated_at)
       VALUES ($1,$2,$3,$4, now() - make_interval(days => $5), $6, lower($6), $7, 1500, 'KZT', 'kg', now() - make_interval(days => $5), now() - make_interval(days => $5))`,
      [id, who.sellerId, location, status, days, title, card]);
    await offer(who.fifteen, who.fifteen, who.pointA, who.names.fifteen, 'active', 15);
    await offer(who.fortyTwoA, who.fortyTwoA, who.pointA, who.names.fortyTwo, 'active', 42);
    await offer(who.fortyTwoB, who.fortyTwoA, who.pointB, who.names.fortyTwo, 'inactive', 42);
    await offer(who.removed, who.removed, who.pointA, who.names.removed, 'active', 20);
    await pool.query("INSERT INTO offer_card_removals (card_id, seller_id, reason, removed_by_user_id) VALUES ($1,$2,'other',$3)", [who.removed, who.sellerId, who.operatorId]);
  });
  await page.context().addCookies([{ name: 'kaida_session', value: who.token, url: baseURL, httpOnly: true, sameSite: 'Lax' }]);
}

async function noOverflow(page: Page, label: string) {
  for (const [width, large] of [[360, false], [320, true]] as const) {
    await page.setViewportSize({ width, height: 800 });
    if (large) await page.addStyleTag({ content: 'html{font-size:200% !important}' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `${label} at ${width}px${large ? ' + 200%' : ''}`).toBe(false);
  }
}

test('RU: «Ещё» → archive with dates and days left, restore to buyers, delete with confirmation, redirect', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const who = identity(testInfo.project.name, 1);
  const errors = watchPageErrors(page);
  try {
    await seed(page, who, baseURL!);

    // «Ещё» → «Архив · 2» (the operator-removed card is not in the archive; nested nav highlights «Ещё»).
    await page.goto('/seller/more');
    await page.getByTestId('more-archive').filter({ hasText: 'Архив · 2' }).click();
    await expect(page).toHaveURL(/\/seller\/archive$/);
    await expect(page.getByRole('navigation', { name: 'Разделы кабинета' }).getByRole('link', { name: 'Профиль', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 1, name: 'Архив · 2' })).toBeVisible();
    const rows = page.locator('[data-testid^="archive-row-"]');
    await expect(rows).toHaveCount(2);
    // The nearest expiry first: 42 days → 2 days left; 15 days → 29 days left.
    await expect(rows.nth(0)).toContainText(who.names.fortyTwo);
    await expect(rows.nth(0)).toContainText('Удалится через 2 дн.');
    await expect(rows.nth(0)).toContainText(/В архиве с \d+/);
    await expect(rows.nth(1)).toContainText(who.names.fifteen);
    await expect(rows.nth(1)).toContainText('Удалится через 29 дн.');
    await expect(page.getByText(who.names.removed)).toHaveCount(0);
    await expect(page.getByText('через 30 дней после переноса они удаляются автоматически', { exact: false })).toBeVisible();
    await noOverflow(page, 'archive list');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();

    // Review → «Восстановить на витрину» → back on the showcase and visible to buyers.
    await page.getByTestId(`archive-row-${who.fifteen}`).click();
    await expect(page.getByTestId('archive-review')).toBeVisible();
    await expect(page.getByTestId(`archive-point-${who.fifteen}`)).toContainText(who.points.a);
    await expect(page.getByTestId(`archive-point-${who.fifteen}`)).toContainText('₸ / кг');
    await noOverflow(page, 'archive review');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.getByRole('button', { name: 'Восстановить на витрину', exact: true }).click();
    await expect(page).toHaveURL(/\/seller(\?|$)/);
    await expect(page.getByRole('status').filter({ hasText: 'Карточка снова на витрине' })).toBeVisible();
    await expect(showcaseCard(page, new RegExp(who.names.fifteen))).toBeVisible();
    await page.goto(`/offers/${who.fifteen}`);
    await expect(page.getByRole('heading', { name: who.names.fifteen })).toBeVisible();

    // Old link: `/seller?tab=archive` → `/seller/archive`.
    await page.goto('/seller?tab=archive');
    await expect(page).toHaveURL(/\/seller\/archive$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Архив · 1' })).toBeVisible();

    // «Удалить» → the confirmation names exactly the archived point; the switched-off point stays.
    await page.getByTestId(`archive-row-${who.fortyTwoA}`).click();
    await page.getByTestId('archive-delete').click();
    const dialog = page.getByRole('alertdialog', { name: `Удалить «${who.names.fortyTwo}»?` });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('archive-delete-points')).toHaveText(who.points.a);
    await expect(dialog).toContainText('Карточку нельзя будет восстановить. Выключенные точки этой карточки останутся.');
    await noOverflow(page, 'delete dialog');
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await page.getByTestId('archive-delete').click();
    await page.getByTestId('archive-delete-confirm').click();
    await expect(page.getByRole('status').filter({ hasText: 'Карточка удалена' })).toBeVisible();
    await expect(page.getByTestId('archive-empty')).toContainText('14 дней');
    await expect(page).toHaveURL(/\/seller\/archive$/);

    const rowsAfter = await withPool(async (pool) => (await pool.query('SELECT id, status, deleted_reason FROM offers WHERE card_id=$1 ORDER BY id', [who.fortyTwoA])).rows);
    expect(rowsAfter).toEqual([
      { id: who.fortyTwoA, status: 'inactive', deleted_reason: 'seller' },
      { id: who.fortyTwoB, status: 'inactive', deleted_reason: null },
    ]);
    // The Seller still has the switched-off point; buyers never see the deleted one.
    await page.goto('/seller');
    await expect(showcaseCard(page, new RegExp(who.names.fortyTwo))).toContainText('Выключено');
    await page.goto(`/offers/${who.fortyTwoA}`);
    await expect(page.getByRole('heading', { name: who.names.fortyTwo })).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await cleanup(who);
  }
});

test('KK: archive, review and delete confirmation in Kazakh without overflow', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(60_000);
  const who = identity(testInfo.project.name, 2);
  const errors = watchPageErrors(page);
  try {
    await setLocaleCookie(page.context(), 'kk');
    await seed(page, who, baseURL!);
    await page.goto('/seller/more');
    await page.getByTestId('more-archive').filter({ hasText: 'Мұрағат · 2' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Мұрағат · 2' })).toBeVisible();
    await expect(page.getByTestId(`archive-row-${who.fortyTwoA}`)).toContainText('2 күннен кейін жойылады');
    await expect(page.getByTestId(`archive-row-${who.fifteen}`)).toContainText('29 күннен кейін жойылады');
    await expect(page.getByTestId(`archive-row-${who.fifteen}`)).toContainText('бастап мұрағатта');
    await noOverflow(page, 'kk archive list');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();

    await page.getByTestId(`archive-row-${who.fortyTwoA}`).click();
    await expect(page.getByRole('button', { name: 'Витринаға қайтару', exact: true })).toBeVisible();
    await page.getByTestId('archive-delete').click();
    const dialog = page.getByRole('alertdialog', { name: `«${who.names.fortyTwo}» жойылсын ба?` });
    await expect(dialog).toContainText('Мына нүктелер жойылады:');
    await expect(dialog.getByRole('button', { name: 'Біржола жою' })).toBeVisible();
    await noOverflow(page, 'kk delete dialog');
    expect(errors).toEqual([]);
  } finally {
    await cleanup(who);
  }
});
