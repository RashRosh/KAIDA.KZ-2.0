import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { returningVisitorState } from './browser-state';
import { morePhone, SEED_POINT, setLocaleCookie } from './buyer-helpers';
import {
  E2E_TELEGRAM_BOT_USERNAME,
  E2E_TELEGRAM_WEBHOOK_SECRET,
  PILOT_AUTH_BASE_URL,
  pilotAuthPhone,
  TELEGRAM_STUB_BASE_URL,
} from './pilot-auth-e2e';

function watchPageErrors(page: Page, options: { allowAnonymous401?: boolean } = {}) {
  const errors: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (options.allowAnonymous401 && /status of 401 \(Unauthorized\)/.test(text)) return;
    if (message.type() === 'error' || /hydrat|did not match|server rendered/i.test(text)) {
      errors.push(`console.${message.type()}: ${text}`);
    }
  });
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  return errors;
}

function extractToken(botUrl: string): string {
  const match = /\?start=([A-Za-z0-9_-]+)$/.exec(botUrl);
  if (!match) throw new Error(`Missing start token in ${botUrl}`);
  return match[1]!;
}

function extractSixDigitCode(text: string): string {
  const match = /\b([0-9]{6})\b/.exec(text);
  if (!match) throw new Error(`Missing 6-digit code in "${text}"`);
  return match[1]!;
}

async function cleanupPhones(phones: string[]) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    await pool.query('DELETE FROM operator_manual_otp_events WHERE target_phone_e164 = ANY($1) OR operator_user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))', [phones]);
    await pool.query('DELETE FROM telegram_otp_link_tokens WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query('DELETE FROM telegram_otp_links WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query('DELETE FROM pilot_seller_allowlist WHERE phone_e164 = ANY($1) OR added_by_user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))', [phones]);
    await pool.query('DELETE FROM contact_verification_challenges WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (
      SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
    )`, [phones]);
    await pool.query(`DELETE FROM locations WHERE seller_id IN (
      SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
    )`, [phones]);
    await pool.query(`DELETE FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))`, [phones]);
    await pool.query(`DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))`, [phones]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query('DELETE FROM users WHERE phone_e164 = ANY($1)', [phones]);
  } finally {
    await pool.end();
  }
}

async function completeTelegramDeepLink(
  request: APIRequestContext,
  input: { botUrl: string; phone: string; tgId: number; updateBase: number },
): Promise<string> {
  const token = extractToken(input.botUrl);
  const startRes = await request.post(`${PILOT_AUTH_BASE_URL}/api/integrations/telegram/webhook`, {
    headers: { 'x-telegram-bot-api-secret-token': E2E_TELEGRAM_WEBHOOK_SECRET },
    data: {
      update_id: input.updateBase,
      message: {
        message_id: input.updateBase,
        from: { id: input.tgId, is_bot: false },
        chat: { id: input.tgId, type: 'private' },
        text: `/start ${token}`,
      },
    },
  });
  expect(startRes.status()).toBe(200);

  const contactRes = await request.post(`${PILOT_AUTH_BASE_URL}/api/integrations/telegram/webhook`, {
    headers: { 'x-telegram-bot-api-secret-token': E2E_TELEGRAM_WEBHOOK_SECRET },
    data: {
      update_id: input.updateBase + 1,
      message: {
        message_id: input.updateBase + 1,
        from: { id: input.tgId, is_bot: false },
        chat: { id: input.tgId, type: 'private' },
        contact: { phone_number: input.phone, user_id: input.tgId },
      },
    },
  });
  expect(contactRes.status()).toBe(200);

  const messagesRes = await request.get(`${TELEGRAM_STUB_BASE_URL}/__messages?chat_id=${input.tgId}`);
  expect(messagesRes.ok()).toBe(true);
  const { messages } = await messagesRes.json() as { messages: Array<{ text: string }> };
  expect(messages.length).toBeGreaterThanOrEqual(2);
  return extractSixDigitCode(messages.at(-1)!.text);
}

async function loginViaTelegramApi(
  request: APIRequestContext,
  input: { phone: string; tgId: number; updateBase: number },
) {
  const issued = await request.post(`${PILOT_AUTH_BASE_URL}/api/auth/otp/request`, {
    data: { phone: input.phone },
  });
  expect(issued.status()).toBe(201);
  const payload = await issued.json() as {
    challenge: { id: string };
    delivery: { mode: 'telegram'; status: 'sent' | 'link_required'; botUrl?: string };
  };
  expect(payload.delivery.mode).toBe('telegram');
  expect('code' in payload.delivery).toBe(false);

  let code: string;
  if (payload.delivery.status === 'link_required') {
    code = await completeTelegramDeepLink(request, {
      botUrl: payload.delivery.botUrl!,
      phone: input.phone,
      tgId: input.tgId,
      updateBase: input.updateBase,
    });
  } else {
    const messagesRes = await request.get(`${TELEGRAM_STUB_BASE_URL}/__messages?chat_id=${input.tgId}`);
    const { messages } = await messagesRes.json() as { messages: Array<{ text: string }> };
    code = extractSixDigitCode(messages.at(-1)!.text);
  }

  const verified = await request.post(`${PILOT_AUTH_BASE_URL}/api/auth/otp/verify`, {
    data: { challengeId: payload.challenge.id, code },
  });
  expect(verified.status()).toBe(200);
}

test('buyer Telegram OTP login (deep-link + repeat instant), zero testCode, open buyer flows, and unlisted seller invite-only screen', async ({ page }, testInfo) => {
  const errors = watchPageErrors(page, { allowAnonymous401: true });
  const buyerPhone = pilotAuthPhone(testInfo.project.name, 2);
  const tgId = testInfo.project.name === 'mobile' ? 881002 : 882002;
  await cleanupPhones([buyerPhone]);

  try {
    // Buyer search stays 100% open in allowlist mode.
    await page.goto(`${PILOT_AUTH_BASE_URL}/`);
    await page.getByLabel('Какой товар ищете?').fill('баранина');
    await page.getByLabel('Какой товар ищете?').press('Enter');
    await expect(page.getByRole('article').filter({ hasText: SEED_POINT }).first()).toBeVisible();

    // First-time buyer login via AuthModal in Telegram mode.
    await page.goto(`${PILOT_AUTH_BASE_URL}/more`);
    await page.getByRole('button', { name: /^Войти/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Вход в KAIDA.KZ' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Телефон', exact: true }).fill(buyerPhone);

    const requestWait = page.waitForResponse((res) => res.url().endsWith('/api/auth/otp/request') && res.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Получить код' }).click();
    const otpRes = await requestWait;
    expect(otpRes.status()).toBe(201);
    const otpBody = await otpRes.json() as { delivery: { mode: string; status: string; botUsername: string; botUrl: string; code?: string } };
    expect(otpBody.delivery.mode).toBe('telegram');
    expect(otpBody.delivery.status).toBe('link_required');
    expect(otpBody.delivery.botUsername).toBe(E2E_TELEGRAM_BOT_USERNAME);
    expect(otpBody.delivery.code).toBeUndefined();

    // Never renders test mode banner or auth.testCode in Telegram mode.
    await expect(dialog.getByText(/Тестовый режим|Тестовый код/)).toHaveCount(0);
    await expect(dialog.getByTestId('auth-telegram-link')).toBeVisible();
    const botLink = dialog.getByTestId('auth-telegram-bot-link');
    await expect(botLink).toHaveAttribute('href', otpBody.delivery.botUrl);
    await expect(botLink).toHaveAttribute('target', '_blank');
    await expect(dialog.getByTestId('auth-telegram-support')).toHaveAttribute('href', 'https://t.me/kaidasup');

    const code = await completeTelegramDeepLink(page.request, {
      botUrl: otpBody.delivery.botUrl,
      phone: buyerPhone,
      tgId,
      updateBase: tgId,
    });

    await dialog.getByRole('textbox', { name: 'Код из 6 цифр', exact: true }).fill(code);
    await dialog.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(morePhone(buyerPhone), { exact: true })).toBeVisible();

    // Non-operator gets 404 on /operator/pilot-access.
    const opPage = await page.request.get(`${PILOT_AUTH_BASE_URL}/operator/pilot-access`);
    expect(opPage.status()).toBe(404);

    // Unlisted buyer visiting /seller and /seller/points sees calm pilot invite-only screen.
    await page.goto(`${PILOT_AUTH_BASE_URL}/seller`);
    await expect(page.getByTestId('pilot-seller-invite-only')).toBeVisible();
    await expect(page.getByTestId('pilot-seller-support')).toHaveAttribute('href', 'https://t.me/kaidasup');
    await expect(page.getByTestId('pilot-seller-back')).toHaveAttribute('href', '/');

    await page.goto(`${PILOT_AUTH_BASE_URL}/seller/points`);
    await expect(page.getByTestId('pilot-seller-invite-only')).toBeVisible();

    // Direct POST /api/seller/setup returns 403 PILOT_SELLER_INVITE_ONLY.
    const setupRes = await page.request.post(`${PILOT_AUTH_BASE_URL}/api/seller/setup`, {
      data: {
        seller: { displayName: 'Неприглашённый' },
        location: { name: 'Точка', type: 'shop', addressText: 'Алматы' },
      },
    });
    expect(setupRes.status()).toBe(403);
    expect((await setupRes.json()).error.code).toBe('PILOT_SELLER_INVITE_ONLY');

    // Repeat login with already-linked Telegram phone -> instant delivery (status: 'sent'), no /start needed!
    await page.goto(`${PILOT_AUTH_BASE_URL}/more`);
    await page.getByRole('button', { name: 'Выйти из аккаунта', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Войти/ })).toBeVisible();
    // Shift previous challenge back 65s in test DB so resend throttle doesn't stall E2E.
    const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
    try {
      await pool.query("UPDATE auth_otp_challenges SET created_at = created_at - interval '65 seconds' WHERE phone_e164 = $1", [buyerPhone]);
    } finally {
      await pool.end();
    }
    await page.getByRole('button', { name: /^Войти/ }).click();
    const repeatDialog = page.getByRole('dialog', { name: 'Вход в KAIDA.KZ' });
    await repeatDialog.getByRole('textbox', { name: 'Телефон', exact: true }).fill(buyerPhone);
    const repeatReqWait = page.waitForResponse((res) => res.url().endsWith('/api/auth/otp/request') && res.request().method() === 'POST');
    await repeatDialog.getByRole('button', { name: 'Получить код' }).click();
    const repeatOtpRes = await repeatReqWait;
    expect(repeatOtpRes.status()).toBe(201);
    const repeatBody = await repeatOtpRes.json() as { delivery: { mode: string; status: string; botUsername: string; code?: string } };
    expect(repeatBody.delivery).toEqual({ mode: 'telegram', status: 'sent', botUsername: E2E_TELEGRAM_BOT_USERNAME });
    expect(repeatBody.delivery.code).toBeUndefined();
    await expect(repeatDialog.getByTestId('auth-telegram-sent')).toBeVisible();
    await expect(repeatDialog.getByText(/Тестовый режим|Тестовый код/)).toHaveCount(0);

    const msgsRes = await page.request.get(`${TELEGRAM_STUB_BASE_URL}/__messages?chat_id=${tgId}`);
    const { messages } = await msgsRes.json() as { messages: Array<{ text: string }> };
    const repeatCode = extractSixDigitCode(messages.at(-1)!.text);
    await repeatDialog.getByRole('textbox', { name: 'Код из 6 цифр', exact: true }).fill(repeatCode);
    await repeatDialog.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(repeatDialog).toBeHidden();
    await expect(page.getByText(morePhone(buyerPhone), { exact: true })).toBeVisible();

    expect(errors).toEqual([]);
  } finally {
    await cleanupPhones([buyerPhone]);
  }
});

test('operator /operator/pilot-access allowlist + manual OTP fallback (2A + 3A) + seller setup and extra point phone verify', async ({ browser }, testInfo) => {
  const operatorPhone = pilotAuthPhone(testInfo.project.name, 1);
  const sellerPhone = pilotAuthPhone(testInfo.project.name, 3);
  const extraPointPhone = pilotAuthPhone(testInfo.project.name, 4);
  const operatorTgId = testInfo.project.name === 'mobile' ? 881001 : 882001;
  await cleanupPhones([operatorPhone, sellerPhone, extraPointPhone]);

  const opContext = await browser.newContext({ storageState: returningVisitorState });
  const sellerContext = await browser.newContext({ storageState: returningVisitorState });
  try {
    const opPage = await opContext.newPage();
    const sellerPage = await sellerContext.newPage();
    const opErrors = watchPageErrors(opPage);
    const sellerErrors = watchPageErrors(sellerPage);

    // 1. Operator logs in via Telegram stub and opens /operator -> /operator/pilot-access.
    await loginViaTelegramApi(opPage.request, { phone: operatorPhone, tgId: operatorTgId, updateBase: operatorTgId });
    await opPage.goto(`${PILOT_AUTH_BASE_URL}/operator`);
    await expect(opPage.getByTestId('operator-pilot-access-link')).toBeVisible();
    await opPage.getByTestId('operator-pilot-access-link').click();
    await expect(opPage).toHaveURL(/\/operator\/pilot-access$/);
    await expect(opPage.getByTestId('pilot-allowlist-mode')).toContainText('по приглашению');

    // 2. Operator adds sellerPhone to pilot_seller_allowlist.
    await opPage.getByLabel('Номер продавца (+7…)').fill(sellerPhone);
    await opPage.getByLabel('Заметка (необязательно)').fill('Пилотная точка Е2Е');
    await opPage.getByTestId('allowlist-add-submit').click();
    await expect(opPage.getByTestId(`allowlist-row-${sellerPhone}`)).toBeVisible();

    // 3. Seller (without Telegram) opens AuthModal and requests OTP -> gets link_required, no testCode.
    await sellerPage.goto(`${PILOT_AUTH_BASE_URL}/more`);
    await sellerPage.getByRole('button', { name: /^Войти/ }).click();
    const dialog = sellerPage.getByRole('dialog', { name: 'Вход в KAIDA.KZ' });
    await dialog.getByRole('textbox', { name: 'Телефон', exact: true }).fill(sellerPhone);
    await dialog.getByRole('button', { name: 'Получить код' }).click();
    await expect(dialog.getByTestId('auth-telegram-link')).toBeVisible();
    await expect(dialog.getByText(/Тестовый режим|Тестовый код/)).toHaveCount(0);

    // 4. Operator reveals the active code once on /operator/pilot-access and sees audit entry.
    await opPage.getByLabel('Телефон продавца или точки').fill(sellerPhone);
    await opPage.getByTestId('operator-reveal-otp-submit').click();
    const codeText = (await opPage.getByTestId('operator-revealed-otp-code').innerText()).trim();
    expect(codeText).toMatch(/^[0-9]{6}$/);
    await expect(opPage.getByTestId('manual-otp-audit-list')).toContainText(sellerPhone);

    // 5. Seller enters the operator-dictated code in the already-open AuthModal and logs in!
    await dialog.getByRole('textbox', { name: 'Код из 6 цифр', exact: true }).fill(codeText);
    await dialog.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(sellerPage.getByText(morePhone(sellerPhone), { exact: true })).toBeVisible();

    // 6. Allowlisted seller sets up their first point and adds an extra point phone (Decision 3A).
    const setupRes = await sellerPage.request.post(`${PILOT_AUTH_BASE_URL}/api/seller/setup`, {
      data: {
        seller: { displayName: 'Пилотный Продавец' },
        location: { name: 'Точка Пилот', type: 'shop', addressText: 'ул. Абая 10' },
      },
    });
    expect(setupRes.status()).toBe(201);
    const { seller } = await setupRes.json() as { seller: { locations: Array<{ id: string }> } };
    const locationId = seller.locations[0]!.id;

    // Save extra point phone on the point.
    const detailsRes = await sellerPage.request.put(`${PILOT_AUTH_BASE_URL}/api/seller/locations/${locationId}/details`, {
      data: {
        phone: extraPointPhone,
        whatsapp: null,
        openingHours: {
          timeZone: 'Asia/Almaty',
          days: {
            mon: { kind: 'unset' }, tue: { kind: 'unset' }, wed: { kind: 'unset' },
            thu: { kind: 'unset' }, fri: { kind: 'unset' }, sat: { kind: 'unset' }, sun: { kind: 'unset' },
          },
        },
      },
    });
    expect(detailsRes.status()).toBe(200);

    // Seller opens /seller/points, opens the point editor, clicks Подтвердить on the extra point phone -> Telegram link block (no auth.testCode!).
    await sellerPage.goto(`${PILOT_AUTH_BASE_URL}/seller/points`);
    await expect(sellerPage.getByTestId('pilot-seller-invite-only')).toHaveCount(0);
    await sellerPage.getByRole('button', { name: /Точка Пилот/ }).click();
    await sellerPage.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    await expect(sellerPage.getByTestId('point-contact-telegram-link')).toBeVisible();
    await expect(sellerPage.getByText(/Тестовый код/)).toHaveCount(0);

    // Operator reveals manual OTP for the extra point phone (Decision 3A).
    await opPage.getByLabel('Телефон продавца или точки').fill(extraPointPhone);
    await opPage.getByTestId('operator-reveal-otp-submit').click();
    await expect(opPage.getByTestId('operator-revealed-otp')).toContainText(extraPointPhone);
    const pointCode = (await opPage.getByTestId('operator-revealed-otp-code').innerText()).trim();
    expect(pointCode).toMatch(/^[0-9]{6}$/);

    // Seller enters the 6-digit code in PointContactStatus -> contact verified!
    await sellerPage.getByLabel('Код из 6 цифр').fill(pointCode);
    await sellerPage.getByRole('button', { name: 'Подтвердить номер', exact: true }).click();
    await expect(sellerPage.getByText('Номер подтверждён', { exact: true }).first()).toBeVisible();

    // 7. Operator removes sellerPhone from allowlist.
    await opPage.getByTestId(`allowlist-remove-${sellerPhone}`).click();
    await expect(opPage.getByTestId(`allowlist-row-${sellerPhone}`)).toHaveCount(0);

    expect(opErrors).toEqual([]);
    expect(sellerErrors).toEqual([]);
  } finally {
    await opContext.close();
    await sellerContext.close();
    await cleanupPhones([operatorPhone, sellerPhone, extraPointPhone]);
  }
});

for (const locale of ['ru', 'kk'] as const) {
  test(`zero horizontal overflow on Telegram AuthModal, pilot-seller-invite-only, and /operator/pilot-access at 360px and 320px + 200% (${locale})`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Narrow-viewport geometry check runs on mobile project.');
    const buyerPhone = pilotAuthPhone(testInfo.project.name, locale === 'ru' ? 5 : 6);
    const modalPhone = pilotAuthPhone(testInfo.project.name, locale === 'ru' ? 7 : 8);
    const operatorPhone = pilotAuthPhone(testInfo.project.name, 9);
    const buyerTgId = locale === 'ru' ? 881005 : 881006;
    const opTgId = 881009;
    await cleanupPhones([buyerPhone, modalPhone, ...(locale === 'ru' ? [operatorPhone] : [])]);

    const applyWidth = async (p: Page, width: number) => {
      await p.setViewportSize({ width, height: 800 });
      if (width === 320) {
        await p.addStyleTag({ content: 'html { font-size: 32px !important; }' });
        await expect(p.locator('html')).toHaveCSS('font-size', '32px');
      }
      await p.evaluate(() => document.fonts.ready);
      return p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
    };

    const buyerCtx = await browser.newContext({ storageState: returningVisitorState });
    const modalCtx = await browser.newContext({ storageState: returningVisitorState });
    const opCtx = locale === 'ru' ? await browser.newContext({ storageState: returningVisitorState }) : null;
    try {
      await setLocaleCookie(buyerCtx, locale);
      await setLocaleCookie(modalCtx, locale);
      const buyerPage = await buyerCtx.newPage();
      const modalPage = await modalCtx.newPage();

      // 1. AuthModal in Telegram OTP link_required step at 360px and 320px + 200%.
      await modalPage.goto(`${PILOT_AUTH_BASE_URL}/more`);
      await modalPage.getByRole('button', { name: locale === 'ru' ? /^Войти/ : /^Кіру/ }).click();
      const dialog = modalPage.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Телефон', exact: true }).fill(modalPhone);
      await dialog.getByRole('button', { name: locale === 'ru' ? 'Получить код' : 'Код алу' }).click();
      await expect(dialog.getByTestId('auth-telegram-link')).toBeVisible();
      for (const width of [360, 320]) {
        const overflow = await applyWidth(modalPage, width);
        expect(overflow, `${locale} ${width}px AuthModal Telegram overflow`).toBe(0);
        const dialogOverflow = await dialog.evaluate((el) => Math.max(0, el.scrollWidth - el.clientWidth));
        expect(dialogOverflow, `${locale} ${width}px AuthModal dialog internal overflow`).toBe(0);
      }

      // 2. /seller pilot-seller-invite-only screen at 360px and 320px + 200%.
      await loginViaTelegramApi(buyerPage.request, { phone: buyerPhone, tgId: buyerTgId, updateBase: buyerTgId });
      for (const width of [360, 320]) {
        await buyerPage.goto(`${PILOT_AUTH_BASE_URL}/seller`);
        await expect(buyerPage.getByTestId('pilot-seller-invite-only')).toBeVisible();
        const overflow = await applyWidth(buyerPage, width);
        expect(overflow, `${locale} ${width}px /seller invite-only overflow`).toBe(0);
      }

      // 3. /operator/pilot-access (Russian-only operator surface) at 360px and 320px + 200%.
      if (opCtx) {
        const opPage = await opCtx.newPage();
        await loginViaTelegramApi(opPage.request, { phone: operatorPhone, tgId: opTgId, updateBase: opTgId + 50 });
        for (const width of [360, 320]) {
          await opPage.goto(`${PILOT_AUTH_BASE_URL}/operator/pilot-access`);
          await expect(opPage.getByTestId('operator-pilot-access')).toBeVisible();
          const overflow = await applyWidth(opPage, width);
          expect(overflow, `ru ${width}px /operator/pilot-access overflow`).toBe(0);
        }
      }
    } finally {
      await buyerCtx.close();
      await modalCtx.close();
      if (opCtx) await opCtx.close();
      await cleanupPhones([buyerPhone, modalPhone, ...(locale === 'ru' ? [operatorPhone] : [])]);
    }
  });
}
