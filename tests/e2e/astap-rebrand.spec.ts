import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { testDatabaseUrl } from '../integration/database';
import { emptyBrowserState, returningVisitorState } from './browser-state';
import { morePhone, setLocaleCookie } from './buyer-helpers';

const OPERATOR_PHONE = '+77000992503';

async function withPool<T>(run: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

function makeSellerIdentity() {
  return {
    userId: 'a57a9e10-0001-4000-8000-000000000001',
    sellerId: 'a57a9e10-1001-4000-8000-000000000001',
    pointId: 'a57a9e10-2001-4000-8000-000000000001',
    offerLive: 'a57a9e10-3001-4000-8000-000000000001',
    offerSecond: 'a57a9e10-3001-4000-8000-000000000002',
    phone: '+77009621001',
    token: 'astap-rebrand-e2e-seller-session',
    pointName: 'Зелёный базар · павильон 12',
  };
}

type SellerIdentity = ReturnType<typeof makeSellerIdentity>;

async function cleanupSeller(who: SellerIdentity) {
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

async function seedSeller(page: Page, who: SellerIdentity, baseURL: string) {
  await cleanupSeller(who);
  await withPool(async (pool) => {
    await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,now())', [who.userId, who.phone]);
    await pool.query(
      "INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1,$2,$3,now(),now() + interval '1 day')",
      [randomUUID(), who.userId, digestSessionToken(who.token)],
    );
    await pool.query("INSERT INTO sellers (id, display_name, owner_user_id) VALUES ($1,'Продавец ASTAP',$2)", [who.sellerId, who.userId]);
    await pool.query(
      `INSERT INTO locations (id, seller_id, name, address_text, type, latitude, longitude, opening_hours_needs_review)
       VALUES ($1,$2,$3,'Алматы, ул. Жибек Жолы, 53','market',43.263,76.956,false)`,
      [who.pointId, who.sellerId, who.pointName],
    );
    const insertOffer = (id: string, title: string, price: number, daysAgo: number) =>
      pool.query(
        `INSERT INTO offers (id, seller_id, location_id, status, last_confirmed_at, title, title_search, card_id, price_amount, price_currency, price_unit_code, created_at, updated_at)
         VALUES ($1,$2,$3,'active', now() - make_interval(days => $4), $5, lower($5), $1, $6, 'KZT', 'kg', now() - make_interval(days => $4), now() - make_interval(days => $4))`,
        [id, who.sellerId, who.pointId, daysAgo, title, price],
      );
    await insertOffer(who.offerLive, 'Говядина свежая', 4800, 0);
    await insertOffer(who.offerSecond, 'Домашние манты', 2500, 4);
  });
  await page.context().addCookies([
    { name: 'kaida_session', value: who.token, url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
}

async function signInOperator(page: Page) {
  let issuedRes = await page.request.post('/api/auth/otp/request', { data: { phone: OPERATOR_PHONE } });
  if (issuedRes.status() === 429) {
    await withPool(async (pool) => {
      await pool.query(
        "UPDATE auth_otp_challenges SET created_at = created_at - interval '20 minutes' WHERE phone_e164 = $1",
        [OPERATOR_PHONE],
      );
    });
    issuedRes = await page.request.post('/api/auth/otp/request', { data: { phone: OPERATOR_PHONE } });
  }
  expect(issuedRes.status()).toBe(201);
  const issued = await issuedRes.json() as { challenge: { id: string }; delivery: { code: string } };
  const verified = await page.request.post('/api/auth/otp/verify', {
    data: { challengeId: issued.challenge.id, code: issued.delivery.code },
  });
  expect(verified.ok()).toBe(true);
}

const captureDir = process.env.KAIDA_ASTAP_CAPTURE_DIR?.trim() || '';

async function maybeCapture(page: Page, filename: string) {
  if (!captureDir) return;
  await mkdir(captureDir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(captureDir, filename), animations: 'disabled' });
}

async function expectZeroVisibleKaida(page: Page, label: string) {
  const bodyText = await page.evaluate(() => document.body.innerText);
  expect(bodyText, `${label}: visible text must not contain KAIDA`).not.toMatch(/\bKAIDA\b/i);
  expect(bodyText, `${label}: visible text must not contain astap.kz`).not.toMatch(/astap\.kz/i);
}

async function expectNoOverflow(page: Page, width: number, label: string) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.innerWidth, label).toBe(width);
  expect(metrics.scrollWidth, `${label}: horizontal overflow`).toBeLessThanOrEqual(metrics.clientWidth);
}

test('first-time visitor (no cookies) lands directly on ASTAP Search Home without /welcome redirect', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== 'mobile', 'Run explicit viewport sweep once.');
  const context = await browser.newContext({
    baseURL,
    storageState: emptyBrowserState,
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('img', { name: 'ASTAP' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'ASTAP' })).toHaveCSS('fill', 'rgb(153, 0, 204)');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
  await expect(page.getByRole('searchbox', { name: 'Какой товар ищете?' })).toBeVisible();
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);
  await expect(page.locator('.fe-live')).toHaveCount(0);
  await expectZeroVisibleKaida(page, 'first-visit /');
  await expectNoOverflow(page, 360, 'first-visit 360');
  await maybeCapture(page, '01-buyer-home-first-visit-360-ru.png');

  await context.close();
});

test('returning visitor opens / directly and /welcome redirects cleanly to / without redirect loop', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== 'mobile', 'Single run check.');
  const context = await browser.newContext({
    baseURL,
    storageState: returningVisitorState,
    viewport: { width: 360, height: 800 },
  });
  const page = await context.newPage();

  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('img', { name: 'ASTAP' })).toBeVisible();

  await page.goto('/welcome');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('img', { name: 'ASTAP' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);

  await context.close();
});

test('ASTAP manifest and all SVG/PNG icons return 200 with valid content-types and colors', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'mobile', 'Single run check.');
  const manifestRes = await request.get('/manifest.webmanifest');
  expect(manifestRes.status()).toBe(200);
  const manifest = await manifestRes.json();
  expect(manifest).toMatchObject({
    id: '/',
    start_url: '/',
    scope: '/',
    name: 'ASTAP',
    short_name: 'ASTAP',
    display: 'standalone',
    theme_color: '#9900CC',
  });

  const assets = [
    { url: '/icons/icon.svg', contentType: 'image/svg+xml' },
    { url: '/icons/favicon-32.png', contentType: 'image/png' },
    { url: '/icons/apple-touch-icon.png', contentType: 'image/png' },
    { url: '/icons/icon-192.png', contentType: 'image/png' },
    { url: '/icons/icon-512.png', contentType: 'image/png' },
    { url: '/icons/icon-maskable-512.png', contentType: 'image/png' },
  ];
  for (const asset of assets) {
    const res = await request.get(asset.url);
    expect(res.status(), asset.url).toBe(200);
    expect(res.headers()['content-type'], asset.url).toContain(asset.contentType);
    expect((await res.body()).byteLength, asset.url).toBeGreaterThan(0);
  }

  if (captureDir) {
    await page.setViewportSize({ width: 960, height: 720 });
    await page.goto('/');
    const baseHref = new URL('/', page.url()).toString();
    const wordmarkSvg = await page.getByRole('img', { name: 'ASTAP' }).evaluate((el) => el.outerHTML);
    await page.setContent(`<!doctype html>
      <html lang="en">
      <head>
        <meta charset="utf-8" />
        <base href="${baseHref}" />
        <style>
          body { margin: 0; padding: 32px; font-family: system-ui, sans-serif; background: #F3F5F8; color: #171717; }
          h1 { margin: 0 0 20px; font-size: 20px; }
          .row { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-end; margin-bottom: 28px; }
          .tile { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px; background: #FFFFFF; border: 1px solid rgba(15, 23, 42, 0.18); border-radius: 12px; }
          .tile span { font-size: 12px; color: #4A4A4F; }
          .maskWrap { position: relative; width: 128px; height: 128px; }
          .maskWrap img { width: 128px; height: 128px; display: block; border-radius: 50%; }
          .maskRing { position: absolute; inset: 19%; border: 2px dashed rgba(255,255,255,.75); border-radius: 50%; pointer-events: none; }
        </style>
      </head>
      <body>
        <h1>ASTAP Brand Assets Sheet (#9900CC)</h1>
        <div class="row">
          <div class="tile"><div style="height:26px">${wordmarkSvg}</div><span>Wordmark 1x (26px)</span></div>
          <div class="tile"><div style="transform:scale(2);transform-origin:left center;margin-right:90px;height:26px">${wordmarkSvg}</div><span>Wordmark 2x</span></div>
        </div>
        <div class="row">
          <div class="tile"><img src="/icons/icon.svg" width="64" height="64" alt="icon.svg" /><span>icon.svg</span></div>
          <div class="tile"><img src="/icons/favicon-32.png" width="32" height="32" alt="favicon-32.png" /><span>favicon-32.png</span></div>
          <div class="tile"><img src="/icons/apple-touch-icon.png" width="90" height="90" style="border-radius:20px" alt="apple-touch-icon.png" /><span>apple-touch-icon 180</span></div>
          <div class="tile"><img src="/icons/icon-192.png" width="96" height="96" alt="icon-192.png" /><span>icon-192.png</span></div>
          <div class="tile"><img src="/icons/icon-512.png" width="128" height="128" alt="icon-512.png" /><span>icon-512.png</span></div>
          <div class="tile"><div class="maskWrap"><img src="/icons/icon-maskable-512.png" alt="icon-maskable-512.png" /><span class="maskRing"></span></div><span>maskable-512 (circle mask)</span></div>
        </div>
      </body>
      </html>`);
    await page.waitForLoadState('networkidle');
    await maybeCapture(page, '15-brand-icons-sheet.png');
  }
});

test('buyer, auth, legal, seller, and operator surfaces have zero visible KAIDA copy and pass responsive viewport sweep', async ({ browser, page, context, baseURL }, info) => {
  test.skip(info.project.name !== 'mobile', 'Drives explicit viewports.');
  test.setTimeout(120_000);

  // Responsive Search Home sweep in RU & KK
  const homeViewports: Array<{ width: number; height: number; locale: 'ru' | 'kk'; capture?: string }> = [
    { width: 320, height: 568, locale: 'ru', capture: '02-buyer-home-320-ru.png' },
    { width: 390, height: 844, locale: 'kk', capture: '03-buyer-home-390-kk.png' },
    { width: 768, height: 1024, locale: 'ru', capture: '04-buyer-home-768-ru.png' },
    { width: 1366, height: 900, locale: 'ru', capture: '05-buyer-home-1366-ru.png' },
  ];
  for (const vp of homeViewports) {
    await setLocaleCookie(context, vp.locale);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await expect(page.getByRole('img', { name: 'ASTAP' })).toBeVisible();
    await expectZeroVisibleKaida(page, `home ${vp.locale} ${vp.width}`);
    await expectNoOverflow(page, vp.width, `home ${vp.locale} ${vp.width}`);
    if (vp.capture) await maybeCapture(page, vp.capture);
  }

  // Buyer search results (360 RU)
  await setLocaleCookie(context, 'ru');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/?q=%D0%B1%D0%B0%D1%80%D0%B0%D0%BD%D0%B8%D0%BD%D0%B0');
  await expect(page.getByRole('article').first()).toBeVisible();
  await expectZeroVisibleKaida(page, 'buyer results');
  await expectNoOverflow(page, 360, 'buyer results 360');
  await maybeCapture(page, '06-buyer-results-360-ru.png');

  // Buyer More (RU + KK) & Help
  await page.goto('/more');
  await expect(page.getByTestId('buyer-more-help')).toContainText('Как работает ASTAP');
  await expectZeroVisibleKaida(page, 'buyer more RU');
  await maybeCapture(page, '07-buyer-more-360-ru.png');

  await setLocaleCookie(context, 'kk');
  await page.goto('/more');
  await expect(page.getByTestId('buyer-more-help')).toContainText('ASTAP қалай жұмыс істейді');
  await expectZeroVisibleKaida(page, 'buyer more KK');

  await setLocaleCookie(context, 'ru');
  await page.goto('/more/help');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Как работает ASTAP');
  await expectZeroVisibleKaida(page, 'buyer help RU');
  await maybeCapture(page, '08-buyer-help-360-ru.png');

  // Auth modal
  await page.goto('/more');
  await page.getByRole('button', { name: /^Войти/ }).click();
  await expect(page.getByRole('dialog', { name: 'Вход в ASTAP' })).toBeVisible();
  await expectZeroVisibleKaida(page, 'auth modal RU');
  await maybeCapture(page, '09-auth-modal-360-ru.png');
  await page.keyboard.press('Escape');

  // Legal pages (Privacy + Terms)
  for (const legalPath of ['/privacy', '/terms']) {
    await page.goto(legalPath);
    await expect(page.getByRole('main')).toContainText('ASTAP');
    await expectZeroVisibleKaida(page, `legal ${legalPath}`);
    if (legalPath === '/privacy') await maybeCapture(page, '14-legal-privacy-360-ru.png');
  }

  // Seller Showcase (360 & 1366) & Seller More with a real seeded SSR seller session and live no-photo offers
  const sellerWho = makeSellerIdentity();
  const sellerContext = await browser.newContext({ baseURL });
  try {
    await setLocaleCookie(sellerContext, 'ru');
    const sellerPage = await sellerContext.newPage();
    await seedSeller(sellerPage, sellerWho, baseURL!);

    await sellerPage.setViewportSize({ width: 360, height: 800 });
    await sellerPage.goto('/seller');
    await expect(sellerPage.getByText('Говядина свежая')).toBeVisible();
    await expect(sellerPage.locator('.i-logo').first()).toBeVisible();
    await expectZeroVisibleKaida(sellerPage, 'seller showcase 360');
    await expectNoOverflow(sellerPage, 360, 'seller showcase 360');
    await maybeCapture(sellerPage, '10-seller-showcase-360-ru.png');

    await sellerPage.setViewportSize({ width: 1366, height: 900 });
    await sellerPage.goto('/seller');
    await expect(sellerPage.getByText('Говядина свежая')).toBeVisible();
    await expect(sellerPage.locator('.i-logo').first()).toBeVisible();
    await expectZeroVisibleKaida(sellerPage, 'seller showcase 1366');
    await expectNoOverflow(sellerPage, 1366, 'seller showcase 1366');
    await maybeCapture(sellerPage, '11-seller-showcase-1366-ru.png');

    await sellerPage.setViewportSize({ width: 360, height: 800 });
    await sellerPage.goto('/seller/more');
    await expect(sellerPage.getByText(morePhone(sellerWho.phone), { exact: true })).toBeVisible();
    await expect(sellerPage.getByTestId('seller-more-buyer-mode')).toBeVisible();
    await expectZeroVisibleKaida(sellerPage, 'seller more 360');
    await expectNoOverflow(sellerPage, 360, 'seller more 360');
    await maybeCapture(sellerPage, '12-seller-more-360-ru.png');
  } finally {
    await sellerContext.close();
    await cleanupSeller(sellerWho);
  }

  // Operator dashboard with a real authenticated operator session via OTP request + verify
  const operatorContext = await browser.newContext({
    baseURL,
    viewport: { width: 1366, height: 900 },
  });
  try {
    await setLocaleCookie(operatorContext, 'ru');
    const operatorPage = await operatorContext.newPage();
    await signInOperator(operatorPage);
    const opRes = await operatorPage.goto('/operator');
    expect(opRes?.status()).toBe(200);
    await expect(operatorPage).toHaveTitle(/ASTAP/);
    await expect(operatorPage.getByTestId('operator-split-layout')).toBeVisible();
    await expect(operatorPage.getByRole('button', { name: /Новые с моего последнего просмотра · \d+/ })).toBeVisible();
    await expectZeroVisibleKaida(operatorPage, 'operator 1366');
    await expectNoOverflow(operatorPage, 1366, 'operator 1366');
    await maybeCapture(operatorPage, '13-operator-1366-ru.png');
  } finally {
    await operatorContext.close();
  }
});
