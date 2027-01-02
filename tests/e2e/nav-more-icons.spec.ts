import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { testDatabaseUrl } from '../integration/database';
import { morePhone, setLocaleCookie } from './buyer-helpers';
import { offerEditor } from './offer-editor-helpers';

// NAV+MORE+ICONS comprehensive E2E suite:
// - Seller 5-item nav (mobile bottom + desktop top) with central "+ Добавить" action
// - Filled vs empty showcase CTA cleanup + quick actions + ActualityTask
// - Price-List dirty nav guard across Nav tabs and central "+ Добавить"
// - Seller More (account, Buyer mode, Actuality & Stats priority cards, Stats sheet with/without points,
//   Complaints, Archive with real count, InlineLanguage RU<->KK, fail-closed support, compact legal, Logout)
// - Buyer 4-item nav (strictly 4 tabs, no /for-you) & Buyer More (guest vs signed-in seller)
// - Responsive matrix (320..1366), 200% zoom, >=44px targets, RU & KK, optional screenshot capture.

const captureDir = process.env.KAIDA_NMI_CAPTURE_DIR?.trim() || '';

function watchPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' || /hydrat|did not match|server rendered/i.test(text)) {
      errors.push(`console.${message.type()}: ${text}`);
    }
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

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const delta = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(delta, `horizontal overflow at ${label}`).toBeLessThanOrEqual(1);
}

async function expectTouchTarget(target: Locator, minSize = 44) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.round(box!.width)).toBeGreaterThanOrEqual(minSize);
  expect(Math.round(box!.height)).toBeGreaterThanOrEqual(minSize);
}

async function captureShot(page: Page, projectName: string, fileName: string) {
  if (!captureDir || projectName !== 'mobile') return;
  await mkdir(captureDir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(captureDir, fileName), animations: 'disabled' });
}

function makeIdentity(project: string, slot: number) {
  const p = project === 'mobile' ? 1 : 2;
  const uuid = (kind: number, n = 0) =>
    `d4a91e30-${kind}00${p}-4000-8000-0000000${String(slot).padStart(2, '0')}${String(n).padStart(3, '0')}`;
  return {
    userId: uuid(0),
    sellerId: uuid(1),
    pointA: uuid(2, 1),
    offerLive: uuid(3, 1),
    offerDue: uuid(3, 2),
    offerArchived: uuid(3, 3),
    phone: `+7700961${p}0${String(slot).padStart(2, '0')}`,
    token: `nmi-e2e-${project}-${slot}`,
    pointName: `Базар точка ${p}-${slot}`,
  };
}

type Identity = ReturnType<typeof makeIdentity>;

async function cleanupIdentity(who: Identity) {
  await withPool(async (pool) => {
    await pool.query('DELETE FROM offer_card_removals WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id=$1)', [who.sellerId]);
    await pool.query('DELETE FROM seller_change_sets WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM offers WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM locations WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM sellers WHERE id=$1', [who.sellerId]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [who.userId]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [who.phone]);
    await pool.query('DELETE FROM users WHERE id=$1 OR phone_e164=$2', [who.userId, who.phone]);
  });
}

async function seedSeller(
  page: Page,
  who: Identity,
  baseURL: string,
  options: { withPoint: boolean; withOffers: boolean },
) {
  await cleanupIdentity(who);
  await withPool(async (pool) => {
    await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,now())', [who.userId, who.phone]);
    await pool.query(
      "INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1,$2,$3,now(),now() + interval '1 day')",
      [randomUUID(), who.userId, digestSessionToken(who.token)],
    );
    await pool.query("INSERT INTO sellers (id, display_name, owner_user_id) VALUES ($1,'Продавец NMI',$2)", [who.sellerId, who.userId]);
    if (options.withPoint) {
      await pool.query(
        `INSERT INTO locations (id, seller_id, name, address_text, type, latitude, longitude, opening_hours_needs_review)
         VALUES ($1,$2,$3,'Алматы, ул. Жибек Жолы, 53','market',43.263,76.956,false)`,
        [who.pointA, who.sellerId, who.pointName],
      );
    }
    if (options.withPoint && options.withOffers) {
      const insertOffer = (id: string, title: string, price: number, daysAgo: number) =>
        pool.query(
          `INSERT INTO offers (id, seller_id, location_id, status, last_confirmed_at, title, title_search, card_id, price_amount, price_currency, price_unit_code, created_at, updated_at)
           VALUES ($1,$2,$3,'active', now() - make_interval(days => $4), $5, lower($5), $1, $6, 'KZT', 'kg', now() - make_interval(days => $4), now() - make_interval(days => $4))`,
          [id, who.sellerId, who.pointA, daysAgo, title, price],
        );
      await insertOffer(who.offerLive, 'Говядина свежая', 4800, 0);
      await insertOffer(who.offerDue, 'Домашние манты', 2500, 4);
      await insertOffer(who.offerArchived, 'Сырники домашние', 2700, 18);
    }
  });
  await page.context().addCookies([
    { name: 'kaida_session', value: who.token, url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
}

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 640, height: 800 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1366, height: 768 },
] as const;

test('Seller 5-item nav, central "+ Добавить", filled showcase cleanup, PriceList dirty guard & nested active states', async ({ page, baseURL }, info) => {
  test.setTimeout(120_000);
  const who = makeIdentity(info.project.name, 1);
  const errors = watchPageErrors(page);

  try {
    await setLocaleCookie(page.context(), 'ru');
    await seedSeller(page, who, baseURL!, { withPoint: true, withOffers: true });

    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/seller');

    const nav = page.getByRole('navigation', { name: 'Разделы кабинета' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link')).toHaveCount(4);
    await expect(nav.getByRole('link', { name: 'Витрина', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Цены', exact: true })).toHaveAttribute('href', '/seller/price-list');
    await expect(nav.getByRole('link', { name: 'Точки', exact: true })).toHaveAttribute('href', '/seller/points');
    await expect(nav.getByRole('link', { name: 'Профиль', exact: true })).toHaveAttribute('href', '/seller/more');

    const addBtn = page.getByTestId('nav-add-product');
    await expect(addBtn).toBeVisible();
    await expect(addBtn).toHaveText('Добавить');
    await expectTouchTarget(addBtn, 44);
    for (const label of ['Витрина', 'Цены', 'Точки', 'Профиль']) {
      await expectTouchTarget(nav.getByRole('link', { name: label, exact: true }), 44);
    }

    // Filled showcase: no duplicate top CTAs, ActualityTask & quick actions preserved.
    await expect(page.getByTestId('showcase-add-cta')).toHaveCount(0);
    await expect(page.getByTestId('showcase-price-list-cta')).toHaveCount(0);
    await expect(page.getByTestId('actuality-task')).toBeVisible();
    const liveCard = page.getByTestId(`seller-card-${who.offerLive}`);
    await expect(liveCard).toBeVisible();
    await expect(liveCard.locator('.photo-shortcut')).toBeVisible();

    await captureShot(page, info.project.name, 'seller-showcase-360-ru.png');

    // Quick price opens sheet and closes cleanly.
    await liveCard.getByTestId('quick-price-open').click();
    const quickPriceDialog = page.getByRole('dialog');
    await expect(quickPriceDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(quickPriceDialog).toHaveCount(0);

    // Quick deactivate hides offer and Undo restores it.
    await liveCard.getByTestId('quick-deactivate').click();
    const undoBtn = page.getByRole('button', { name: 'Отменить', exact: true });
    await expect(undoBtn).toBeVisible();
    await undoBtn.click();
    await expect(liveCard.getByTestId('status-published')).toBeVisible();

    // Central "+ Добавить" opens InputMethodCards Sheet; Escape returns focus to nav-add-product.
    await addBtn.click();
    const addSheet = page.getByRole('dialog', { name: 'Добавить товар', exact: true });
    await expect(addSheet).toBeVisible();
    await expect(addSheet.getByTestId('source-manual-input')).toBeVisible();
    await captureShot(page, info.project.name, 'seller-add-sheet-360-ru.png');
    await page.keyboard.press('Escape');
    await expect(addSheet).toHaveCount(0);
    await expect(addBtn).toBeFocused();

    // 320px and desktop 1366px showcase captures & top nav sync verification.
    await page.setViewportSize({ width: 320, height: 568 });
    await expectNoHorizontalOverflow(page, 'seller showcase 320 RU');
    await captureShot(page, info.project.name, 'seller-showcase-320-ru.png');

    await page.setViewportSize({ width: 1366, height: 768 });
    await expectNoHorizontalOverflow(page, 'seller showcase 1366 RU');
    const desktopNavTop = await nav.evaluate((el) => el.getBoundingClientRect().top);
    const desktopMainTop = await page.locator('main').first().evaluate((el) => el.getBoundingClientRect().top);
    expect(desktopNavTop).toBeLessThan(desktopMainTop);
    await captureShot(page, info.project.name, 'seller-showcase-1366-ru.png');

    // Archive opened from showcase chip highlights Витрина and Back returns to /seller.
    await page.setViewportSize({ width: 360, height: 640 });
    await page.getByTestId('showcase-archive-chip').click();
    await expect(page).toHaveURL(/\/seller\/archive\?from=showcase$/);
    await expect(nav.getByRole('link', { name: 'Витрина', exact: true })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(/\/seller$/);

    // Price-List route + active state + dirty-nav-guard across Nav tabs and "+ Добавить".
    await nav.getByRole('link', { name: 'Цены', exact: true }).click();
    await expect(page).toHaveURL(/\/seller\/price-list$/);
    await expect(nav.getByRole('link', { name: 'Цены', exact: true })).toHaveAttribute('aria-current', 'page');
    await expectNoHorizontalOverflow(page, 'seller price-list 360 RU');
    await captureShot(page, info.project.name, 'seller-price-list-360-ru.png');

    const priceInput = page.getByLabel('Цена товара «Говядина свежая» в тенге');
    await priceInput.fill('4950');

    // Intercept Nav link click -> stay preserves draft.
    await nav.getByRole('link', { name: 'Точки', exact: true }).click();
    const discard = page.getByRole('alertdialog');
    await expect(discard).toBeVisible();
    await captureShot(page, info.project.name, 'seller-price-list-guard-360-ru.png');
    await discard.getByRole('button', { name: 'Продолжить правку', exact: true }).click();
    await expect(discard).toHaveCount(0);
    await expect(priceInput).toHaveValue('4950');

    // Intercept central "+ Добавить" -> stay preserves draft.
    await addBtn.click();
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Продолжить правку', exact: true }).click();
    await expect(discard).toHaveCount(0);
    await expect(priceInput).toHaveValue('4950');

    // Confirm leave -> navigates to /seller/points.
    await nav.getByRole('link', { name: 'Точки', exact: true }).click();
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Выйти без сохранения', exact: true }).click();
    await expect(page).toHaveURL(/\/seller\/points$/);
    await expect(nav.getByRole('link', { name: 'Точки', exact: true })).toHaveAttribute('aria-current', 'page');
    await captureShot(page, info.project.name, 'seller-points-360-ru.png');

    // Central "+ Добавить" from /seller/points preserves back=%2Fseller%2Fpoints.
    await page.getByTestId('nav-add-product').click();
    const pointsAddSheet = page.getByRole('dialog', { name: 'Добавить товар', exact: true });
    await expect(pointsAddSheet).toBeVisible();
    await pointsAddSheet.getByTestId('source-manual-input').click();
    await expect(page).toHaveURL(/\/seller\?new=1&back=%2Fseller%2Fpoints$/);
    await expect(offerEditor(page)).toBeVisible();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(/\/seller\/points$/);

    // Complaints route highlights Профиль.
    await page.goto('/seller/complaints');
    await expect(nav.getByRole('link', { name: 'Профиль', exact: true })).toHaveAttribute('aria-current', 'page');

    // KK showcase capture + 5-item KK nav labels.
    await setLocaleCookie(page.context(), 'kk');
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/seller');
    await expect(page.getByRole('navigation', { name: 'Кабинет бөлімдері' }).getByTestId('nav-add-product')).toHaveText('Қосу');
    await expectNoHorizontalOverflow(page, 'seller showcase 360 KK');
    await captureShot(page, info.project.name, 'seller-showcase-360-kk.png');

    expect(errors).toEqual([]);
  } finally {
    await setLocaleCookie(page.context(), 'ru');
    await cleanupIdentity(who);
  }
});

test('Seller More redesign (with points & without points), Stats sheet, Archive origin, InlineLanguage & zoom matrix', async ({ page, baseURL }, info) => {
  test.setTimeout(120_000);
  const withPointsWho = makeIdentity(info.project.name, 2);
  const noPointsWho = makeIdentity(info.project.name, 3);
  const errors = watchPageErrors(page);

  try {
    await setLocaleCookie(page.context(), 'ru');
    await seedSeller(page, withPointsWho, baseURL!, { withPoint: true, withOffers: true });

    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/seller/more');

    const nav = page.getByRole('navigation', { name: 'Разделы кабинета' });
    await expect(nav.getByRole('link', { name: 'Профиль', exact: true })).toHaveAttribute('aria-current', 'page');

    // Account card, Buyer mode, Actuality & Stats priority cards, Management rows, Support/Language, compact Legal, Logout.
    await expect(page.getByText(morePhone(withPointsWho.phone), { exact: true })).toBeVisible();
    const buyerMode = page.getByTestId('seller-more-buyer-mode');
    await expect(buyerMode).toContainText('Режим покупателя');
    await expectTouchTarget(buyerMode, 44);

    const actualityCard = page.getByTestId('seller-more-actuality');
    await expect(actualityCard).toContainText('Актуальность');
    await expect(actualityCard).toHaveAttribute('href', '/seller?actuality=1');
    await expectTouchTarget(actualityCard, 44);

    const statsBtn = page.getByTestId('seller-more-stats');
    await expect(statsBtn).toContainText('Статистика');
    await expectTouchTarget(statsBtn, 44);

    await expect(page.getByTestId('more-archive')).toContainText('Архив · 1');
    await expect(page.getByTestId('seller-more-support-whatsapp')).toHaveCount(0);
    await expectTouchTarget(page.getByTestId('seller-more-privacy'), 44);
    await expectTouchTarget(page.getByTestId('seller-more-terms'), 44);
    await expectTouchTarget(page.getByTestId('seller-more-logout'), 44);

    await captureShot(page, info.project.name, 'seller-more-360-ru.png');

    // Stats sheet opens with real SellerFeedbackSummaryBlock and restores focus on close.
    await statsBtn.click();
    const statsSheet = page.getByTestId('seller-more-stats-sheet');
    await expect(statsSheet).toBeVisible();
    await expect(page.getByTestId('seller-more-stats-unavailable')).toHaveCount(0);
    await captureShot(page, info.project.name, 'seller-more-stats-sheet-360-ru.png');
    await page.keyboard.press('Escape');
    await expect(statsSheet).toHaveCount(0);
    await expect(statsBtn).toBeFocused();

    // Responsive matrix on Seller More (320..1366) + desktop capture.
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await expectNoHorizontalOverflow(page, `seller more RU ${vp.width}x${vp.height}`);
    }
    await captureShot(page, info.project.name, 'seller-more-1366-ru.png');

    // 200% zoom at 360px: zero horizontal overflow.
    await page.setViewportSize({ width: 360, height: 640 });
    const zoomStyle = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await expectNoHorizontalOverflow(page, 'seller more 360 RU 200%');
    await captureShot(page, info.project.name, 'seller-more-360-zoom200.png');
    await zoomStyle.evaluate((node) => node.parentNode?.removeChild(node));

    // Direct InlineLanguage RU -> KK switch in place.
    await page.getByRole('group', { name: 'Язык' }).getByRole('button', { name: 'Қазақша', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
    await expect(page.getByTestId('seller-more-buyer-mode')).toContainText('Сатып алушы режимі');
    await expect(page.getByTestId('seller-more-actuality')).toContainText('Өзектілік');
    await expect(page.getByTestId('seller-more-stats')).toContainText('Статистика');
    await expectNoHorizontalOverflow(page, 'seller more 360 KK');
    await captureShot(page, info.project.name, 'seller-more-360-kk.png');

    // Switch back to RU and verify Archive from More highlights Ещё and Back returns to /seller/more.
    await page.getByRole('group', { name: 'Тіл' }).getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await page.getByTestId('more-archive').click();
    await expect(page).toHaveURL(/\/seller\/archive$/);
    await expect(nav.getByRole('link', { name: 'Профиль', exact: true })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(/\/seller\/more$/);

    // Buyer mode navigates to /.
    await page.getByTestId('seller-more-buyer-mode').click();
    await expect(page).toHaveURL(/\/(\?.*)?$/);

    // Empty seller (no trading points): empty showcase keeps onboarding showcase-add-cta,
    // and Seller More Stats sheet shows honest unavailable message.
    await seedSeller(page, noPointsWho, baseURL!, { withPoint: false, withOffers: false });
    await page.goto('/seller');
    await expect(page.getByTestId('showcase-add-cta')).toBeVisible();
    await expect(page.getByTestId('showcase-price-list-cta')).toHaveCount(0);

    await page.goto('/seller/more');
    await page.getByTestId('seller-more-stats').click();
    await expect(page.getByTestId('seller-more-stats-unavailable')).toContainText(
      'Статистика появится после добавления торговой точки',
    );
    await page.keyboard.press('Escape');

    expect(errors).toEqual([]);
  } finally {
    await setLocaleCookie(page.context(), 'ru');
    await cleanupIdentity(withPointsWho);
    await cleanupIdentity(noPointsWho);
  }
});

test('Buyer 4-item nav (strictly 4 tabs, no /for-you) & Buyer More redesign (guest + signed-in seller)', async ({ page, baseURL }, info) => {
  test.setTimeout(120_000);
  const who = makeIdentity(info.project.name, 4);
  const errors = watchPageErrors(page);

  try {
    await setLocaleCookie(page.context(), 'ru');
    await page.context().clearCookies();
    await setLocaleCookie(page.context(), 'ru');

    // Guest Buyer More
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/more');

    const buyerNav = page.getByRole('navigation', { name: 'Основная навигация' });
    await expect(buyerNav.getByRole('link')).toHaveCount(4);
    await expect(buyerNav.locator('a[href="/for-you"]')).toHaveCount(0);
    await expect(buyerNav.getByRole('link', { name: 'Профиль', exact: true })).toHaveAttribute('aria-current', 'page');

    await expect(page.getByRole('button', { name: /^Войти/ })).toBeVisible();
    await expect(page.getByTestId('buyer-more-for-you')).toHaveAttribute('href', '/for-you');
    await expect(page.getByTestId('buyer-more-seller-entry')).toContainText('Продавцам');
    await expect(page.getByTestId('buyer-more-help')).toBeVisible();
    await expect(page.getByTestId('buyer-more-logout')).toHaveCount(0);
    await expectTouchTarget(page.getByTestId('buyer-more-for-you'), 44);
    await expectTouchTarget(page.getByTestId('buyer-more-seller-entry'), 44);
    await expectTouchTarget(page.getByTestId('buyer-more-privacy'), 44);
    await expectTouchTarget(page.getByTestId('buyer-more-terms'), 44);
    await expectNoHorizontalOverflow(page, 'buyer more guest 360 RU');
    await captureShot(page, info.project.name, 'buyer-more-guest-360-ru.png');

    // Signed-in existing seller on Buyer More
    await seedSeller(page, who, baseURL!, { withPoint: true, withOffers: true });
    await page.goto('/more');

    await expect(page.getByText(morePhone(who.phone), { exact: true })).toBeVisible();
    await expect(page.getByTestId('buyer-more-for-you')).toBeVisible();
    await expect(page.getByTestId('buyer-more-seller-entry')).toContainText('Моя витрина');
    await expectTouchTarget(page.getByTestId('buyer-more-logout'), 44);
    await captureShot(page, info.project.name, 'buyer-more-auth-360-ru.png');

    // Responsive matrix (320..1366) + desktop capture
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await expectNoHorizontalOverflow(page, `buyer more auth RU ${vp.width}x${vp.height}`);
    }
    await captureShot(page, info.project.name, 'buyer-more-auth-1366-ru.png');

    // Direct InlineLanguage RU -> KK switch in place
    await page.setViewportSize({ width: 360, height: 640 });
    await page.getByRole('group', { name: 'Язык' }).getByRole('button', { name: 'Қазақша', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
    await expect(page.getByTestId('buyer-more-for-you')).toContainText('Сіз үшін');
    await expect(page.getByTestId('buyer-more-seller-entry')).toContainText('Менің витринам');
    await expectNoHorizontalOverflow(page, 'buyer more auth 360 KK');
    await captureShot(page, info.project.name, 'buyer-more-auth-360-kk.png');

    // Switch back to RU and verify Logout works
    await page.getByRole('group', { name: 'Тіл' }).getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await page.getByTestId('buyer-more-logout').click();
    await expect(page.getByTestId('buyer-more-logout')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Войти/ })).toBeVisible();

    expect(errors).toEqual([]);
  } finally {
    await setLocaleCookie(page.context(), 'ru');
    await cleanupIdentity(who);
  }
});
