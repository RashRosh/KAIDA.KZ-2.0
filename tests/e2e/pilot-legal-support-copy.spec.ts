import { expect, test, type Locator, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { chooseLanguageInMore, setLocaleCookie } from './buyer-helpers';

const SUPPORT_ENABLED_ORIGIN = 'http://127.0.0.1:3101';

function watchPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || /hydrat|did not match|server rendered/i.test(message.text())) {
      errors.push(`console.${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  return errors;
}

async function expectTouchTarget(target: Locator, minSize = 44) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(minSize);
  expect(box?.height).toBeGreaterThanOrEqual(minSize);
}

async function expectNoOverflow(page: Page, width: number, selector: string) {
  const geometry = await page.evaluate((copySelector) => {
    const root = document.documentElement;
    return {
      width: window.innerWidth,
      overflow: Math.max(0, root.scrollWidth - root.clientWidth),
      exceedsViewport: root.scrollWidth > window.innerWidth,
      clipped: [...document.querySelectorAll(copySelector)]
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          const style = getComputedStyle(element);
          const clips = style.overflowX === 'hidden' || style.overflow === 'hidden';
          return (clips && element.scrollWidth > element.clientWidth + 1)
            || rect.right > window.innerWidth + 1;
        })
        .map((element) => element.textContent?.trim().slice(0, 40)),
    };
  }, selector);
  expect(geometry).toEqual({ width, overflow: 0, exceedsViewport: false, clipped: [] });
}

test('buyer /more removes demo disclaimer, links /privacy and /terms, and hides Telegram support when unset (3100)', async ({ page }) => {
  const errors = watchPageErrors(page);
  await page.goto('/more?from=p1-test');

  // 2A: demo disclaimer is completely removed.
  await expect(page.getByText('Предложения и цены в этой версии вымышлены.')).toHaveCount(0);
  // B-SUPPORT-TG + K-18 WhatsApp fail-closed on 3100 (unset).
  await expect(page.getByTestId('buyer-more-support')).toHaveCount(0);
  await expect(page.getByTestId('buyer-more-support-whatsapp')).toHaveCount(0);

  await expectTouchTarget(page.getByTestId('buyer-more-privacy'));
  await expectTouchTarget(page.getByTestId('buyer-more-terms'));

  // Navigate to /privacy and return via history Back.
  await page.getByTestId('buyer-more-privacy').click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Политика конфиденциальности' })).toBeVisible();
  await expect(page.getByTestId('legal-effective-date')).toContainText('19.12.2026');
  await expect(page.getByRole('main')).toContainText('Оператор сервиса KAIDA.KZ (частный пилотный проект, г. Алматы, Республика Казахстан)');
  await expect(page.getByTestId('legal-contact-email')).toHaveAttribute('href', 'mailto:propenza@gmail.com');
  await expect(page.getByTestId('legal-contact-telegram')).toHaveCount(0);
  await expect(page.getByTestId('legal-contact-whatsapp')).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expectTouchTarget(page.getByTestId('legal-back'), 48);

  await page.getByTestId('legal-back').click();
  await expect(page).toHaveURL(/\/more\?from=p1-test$/);

  // Navigate to /terms and cross-link to /privacy.
  await page.getByTestId('buyer-more-terms').click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Условия использования' })).toBeVisible();
  await expect(page.getByTestId('legal-effective-date')).toContainText('19.12.2026');
  await expect(page.getByTestId('legal-contact-email')).toHaveAttribute('href', 'mailto:propenza@gmail.com');
  await expect(page.getByTestId('legal-contact-telegram')).toHaveCount(0);
  await expect(page.getByTestId('legal-contact-whatsapp')).toHaveCount(0);
  await expect(page.getByTestId('legal-cross-link')).toHaveAttribute('href', '/privacy');

  expect(errors).toEqual([]);
});

test('direct visit to /privacy falls back to /more via keyboard Back', async ({ page }) => {
  const errors = watchPageErrors(page);
  await page.goto('/privacy');
  const back = page.getByTestId('legal-back');
  await page.keyboard.press('Tab');
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/more$/);
  expect(errors).toEqual([]);
});

test('NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME set on 3101 renders Telegram support on /more, /privacy, /terms, and /seller/more', async ({ page }) => {
  const errors = watchPageErrors(page);

  await page.goto(`${SUPPORT_ENABLED_ORIGIN}/more`);
  const buyerSupport = page.getByTestId('buyer-more-support');
  await expectTouchTarget(buyerSupport);
  await expect(buyerSupport).toHaveAttribute('href', 'https://t.me/kaidasup');
  await expect(buyerSupport).toHaveAttribute('target', '_blank');
  await expect(buyerSupport).toHaveAttribute('rel', 'noopener noreferrer');

  const buyerWhatsapp = page.getByTestId('buyer-more-support-whatsapp');
  await expectTouchTarget(buyerWhatsapp);
  await expect(buyerWhatsapp).toHaveAttribute('href', 'https://wa.me/70000000000');
  await expect(buyerWhatsapp).toHaveAttribute('target', '_blank');
  await expect(buyerWhatsapp).toHaveAttribute('rel', 'noopener noreferrer');

  await page.goto(`${SUPPORT_ENABLED_ORIGIN}/privacy`);
  const privacyTg = page.getByTestId('legal-contact-telegram');
  await expect(privacyTg).toHaveText('@kaidasup');
  await expect(privacyTg).toHaveAttribute('href', 'https://t.me/kaidasup');
  await expect(privacyTg).toHaveAttribute('target', '_blank');
  await expect(privacyTg).toHaveAttribute('rel', 'noopener noreferrer');
  const privacyWa = page.getByTestId('legal-contact-whatsapp');
  await expect(privacyWa).toHaveText('+70000000000');
  await expect(privacyWa).toHaveAttribute('href', 'https://wa.me/70000000000');
  await expect(privacyWa).toHaveAttribute('target', '_blank');
  await expect(privacyWa).toHaveAttribute('rel', 'noopener noreferrer');

  await page.goto(`${SUPPORT_ENABLED_ORIGIN}/terms`);
  const termsTg = page.getByTestId('legal-contact-telegram');
  await expect(termsTg).toHaveText('@kaidasup');
  await expect(termsTg).toHaveAttribute('href', 'https://t.me/kaidasup');
  const termsWa = page.getByTestId('legal-contact-whatsapp');
  await expect(termsWa).toHaveText('+70000000000');
  await expect(termsWa).toHaveAttribute('href', 'https://wa.me/70000000000');

  // Seller /seller/more with mocked signed-in user on 3101 (support shown) and 3100 (support hidden).
  await page.route('**/api/auth/me*', (route) =>
    route.fulfill({ json: { authenticated: true, user: { id: 'p1000000-0000-4000-8000-000000000001', phone: '+77011112233' } } }),
  );
  await page.route('**/api/push/public-key*', (route) => route.fulfill({ json: { publicKey: null } }));

  await page.goto(`${SUPPORT_ENABLED_ORIGIN}/seller/more`);
  const sellerSupport = page.getByTestId('seller-more-support');
  await expectTouchTarget(sellerSupport, 52);
  await expect(sellerSupport).toHaveAttribute('href', 'https://t.me/kaidasup');
  await expect(sellerSupport).toHaveAttribute('target', '_blank');
  await expect(sellerSupport).toHaveAttribute('rel', 'noopener noreferrer');
  const sellerWhatsapp = page.getByTestId('seller-more-support-whatsapp');
  await expectTouchTarget(sellerWhatsapp, 52);
  await expect(sellerWhatsapp).toHaveAttribute('href', 'https://wa.me/70000000000');
  await expect(sellerWhatsapp).toHaveAttribute('target', '_blank');
  await expect(sellerWhatsapp).toHaveAttribute('rel', 'noopener noreferrer');
  await expectTouchTarget(page.getByTestId('seller-more-privacy'), 44);
  await expectTouchTarget(page.getByTestId('seller-more-terms'), 44);

  await page.goto('/seller/more');
  await expect(page.getByTestId('seller-more-support')).toHaveCount(0);
  await expect(page.getByTestId('seller-more-support-whatsapp')).toHaveCount(0);
  await expectTouchTarget(page.getByTestId('seller-more-privacy'), 44);
  await expectTouchTarget(page.getByTestId('seller-more-terms'), 44);

  expect(errors).toEqual([]);
});

test('AuthModal shows consent links in RU and KK and preserves focus trap and Escape', async ({ page, context }) => {
  const errors = watchPageErrors(page);
  await page.goto('/more');
  await page.getByRole('button', { name: /^Войти/ }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const consent = dialog.getByTestId('auth-consent');
  await expect(consent).toContainText('Продолжая, вы принимаете Условия использования и Политику конфиденциальности.');
  await expect(dialog.getByTestId('auth-consent-terms')).toHaveAttribute('href', '/terms');
  await expect(dialog.getByTestId('auth-consent-terms')).toHaveAttribute('target', '_blank');
  await expect(dialog.getByTestId('auth-consent-terms')).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(dialog.getByTestId('auth-consent-privacy')).toHaveAttribute('href', '/privacy');
  await expect(dialog.getByTestId('auth-consent-privacy')).toHaveAttribute('target', '_blank');
  await expect(dialog.getByTestId('auth-consent-privacy')).toHaveAttribute('rel', 'noopener noreferrer');

  // Focus trap stays inside dialog when tabbing past the last consent link.
  await dialog.getByTestId('auth-consent-privacy').focus();
  await page.keyboard.press('Tab');
  const insideDialog = await dialog.evaluate((el) => el.contains(document.activeElement));
  expect(insideDialog).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Kazakh consent text.
  await setLocaleCookie(context, 'kk');
  await page.goto('/more');
  await page.getByRole('button', { name: /^Кіру/ }).click();
  await expect(page.getByTestId('auth-consent')).toContainText(
    'Жалғастыра отырып, сіз Пайдалану шарттарын және Құпиялылық саясатын қабылдайсыз.',
  );
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('language switch translates /more links, /privacy, and /terms to Kazakh', async ({ page }) => {
  const errors = watchPageErrors(page);
  await chooseLanguageInMore(page, 'Қазақша');
  await expect(page.getByText('Бұл нұсқадағы ұсыныстар мен бағалар ойдан шығарылған.')).toHaveCount(0);
  await expect(page.getByTestId('buyer-more-privacy')).toHaveAccessibleName('Құпиялылық');
  await expect(page.getByTestId('buyer-more-terms')).toHaveAccessibleName('Пайдалану шарттары');

  await page.getByTestId('buyer-more-privacy').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Құпиялылық саясаты');
  await expect(page.getByRole('main')).toContainText('KAIDA.KZ сервисінің операторы (жеке пилоттық жоба, Алматы қ., Қазақстан Республикасы)');
  await expect(page.getByTestId('legal-contact-email')).toHaveAttribute('href', 'mailto:propenza@gmail.com');

  await page.getByTestId('legal-cross-link').click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Пайдалану шарттары');
  await expect(page.getByTestId('legal-contact-email')).toHaveAttribute('href', 'mailto:propenza@gmail.com');
  expect(errors).toEqual([]);
});

test('SellerConfirmChange shows confirm.responsibility on /seller/price-list review', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'mobile' ? '+77000996901' : '+77000996902';
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const cleanup = async () => {
    await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (
      SELECT cs.id FROM seller_change_sets cs JOIN sellers s ON s.id=cs.seller_id
      JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=$1
    )`, [phone]);
    await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (
      SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=$1
    )`, [phone]);
    await pool.query(`DELETE FROM offers WHERE seller_id IN (
      SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=$1
    )`, [phone]);
    await pool.query(`DELETE FROM locations WHERE seller_id IN (
      SELECT s.id FROM sellers s JOIN users u ON u.id=s.owner_user_id WHERE u.phone_e164=$1
    )`, [phone]);
    await pool.query(`DELETE FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164=$1)`, [phone]);
    await pool.query(`DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1)`, [phone]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
  };

  try {
    await cleanup();
    const issued = await page.request.post('/api/auth/otp/request', { data: { phone } });
    expect(issued.status()).toBe(201);
    const { challenge, delivery } = await issued.json() as { challenge: { id: string }; delivery: { code: string } };
    const verified = await page.request.post('/api/auth/otp/verify', {
      data: { challengeId: challenge.id, code: delivery.code },
    });
    expect(verified.ok()).toBe(true);

    const seller = await pool.query<{ id: string }>(
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'P1 Продавец' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    const sellerId = seller.rows[0]!.id;
    const point = await pool.query<{ id: string }>(
      "INSERT INTO locations (seller_id, name, address_text, type, latitude, longitude) VALUES ($1, 'Точка P1', 'Алматы', 'shop', 43.25, 76.95) RETURNING id",
      [sellerId],
    );
    await pool.query(
      `INSERT INTO offers (seller_id, location_id, title, title_search, card_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
       VALUES ($1, $2, 'Яблоки P1', 'яблоки p1', gen_random_uuid(), 1000, 'KZT', 'kg', 'active', now())`,
      [sellerId, point.rows[0]!.id],
    );

    await page.goto('/seller/price-list');
    await page.getByLabel('Цена товара «Яблоки P1» в тенге').fill('1150');
    await page.getByTestId('price-list-submit').click();
    await expect(page).toHaveURL(/\/seller\/change-sets\/[0-9a-f-]+/);
    await expect(page.getByTestId('confirm-responsibility')).toBeVisible();
    await expect(page.getByTestId('confirm-responsibility')).toContainText('без предварительной проверки');
  } finally {
    await cleanup().catch(() => undefined);
    await pool.end();
  }
});

for (const locale of ['ru', 'kk'] as const) {
  test(`zero horizontal overflow on /privacy, /terms, /more at 360px and 320px + 200% (${locale})`, async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Narrow-viewport geometry check runs on mobile project.');
    await setLocaleCookie(context, locale);
    for (const width of [360, 320]) {
      for (const path of ['/more', '/privacy', '/terms']) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${SUPPORT_ENABLED_ORIGIN}${path}`);
        if (width === 320) {
          await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
          await expect(page.locator('html')).toHaveCSS('font-size', '32px');
        }
        await page.evaluate(() => document.fonts.ready);
        await expectNoOverflow(page, width, 'header h1, main h2, main p, main li, main a');
      }
    }
  });
}
