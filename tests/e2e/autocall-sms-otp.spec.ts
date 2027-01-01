import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { AUTOCALL_STUB_BASE_URL, SMS_AUTH_BASE_URL, smsAuthPhone } from './autocall-sms-e2e';
import { returningVisitorState } from './browser-state';
import { morePhone, setLocaleCookie } from './buyer-helpers';
import { E2E_TELEGRAM_WEBHOOK_SECRET, TELEGRAM_STUB_BASE_URL } from './pilot-auth-e2e';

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
    await pool.query(
      'DELETE FROM auth_otp_sms_dispatches WHERE challenge_id IN (SELECT id FROM auth_otp_challenges WHERE phone_e164 = ANY($1))',
      [phones],
    );
    await pool.query(
      'DELETE FROM auth_otp_sms_dispatches WHERE challenge_id IN (SELECT id FROM contact_verification_challenges WHERE phone_e164 = ANY($1))',
      [phones],
    );
    await pool.query('DELETE FROM telegram_otp_link_tokens WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query('DELETE FROM telegram_otp_links WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query('DELETE FROM contact_verification_challenges WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (
      SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
    )`, [phones]);
    await pool.query(`DELETE FROM locations WHERE seller_id IN (
      SELECT s.id FROM sellers s JOIN users u ON u.id = s.owner_user_id WHERE u.phone_e164 = ANY($1)
    )`, [phones]);
    await pool.query('DELETE FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))', [phones]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164 = ANY($1))', [phones]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164 = ANY($1)', [phones]);
    await pool.query('DELETE FROM users WHERE phone_e164 = ANY($1)', [phones]);
  } finally {
    await pool.end();
  }
}

async function latestSmsFor(request: APIRequestContext, phone: string) {
  const res = await request.get(`${AUTOCALL_STUB_BASE_URL}/__requests?number=${encodeURIComponent(phone)}`);
  expect(res.ok()).toBe(true);
  const { requests } = await res.json() as {
    requests: Array<{ number: string; code: string; language: string; customId: string }>;
  };
  return requests;
}

for (const locale of ['ru', 'kk'] as const) {
  test(`buyer SMS primary login in ${locale} with explicit Telegram fallback button visible and zero testCode`, async ({ browser }, testInfo) => {
    const phone = smsAuthPhone(testInfo.project.name, locale === 'ru' ? 1 : 2);
    await cleanupPhones([phone]);

    const ctx = await browser.newContext({ storageState: returningVisitorState });
    try {
      await setLocaleCookie(ctx, locale);
      const page = await ctx.newPage();
      const errors = watchPageErrors(page, { allowAnonymous401: true });

      await page.goto(`${SMS_AUTH_BASE_URL}/more`);
      await page.getByRole('button', { name: locale === 'ru' ? /^Войти/ : /^Кіру/ }).click();

      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByTestId('auth-channel-hint')).toContainText('SMS');
      await expect(dialog.getByTestId('auth-fallback-telegram')).toBeVisible();

      await dialog.getByRole('textbox', { name: 'Телефон', exact: true }).fill(phone);
      const reqWait = page.waitForResponse((res) => res.url().endsWith('/api/auth/otp/request') && res.request().method() === 'POST');
      await dialog.getByRole('button', { name: locale === 'ru' ? 'Получить код' : 'Код алу', exact: true }).click();
      const otpRes = await reqWait;
      expect(otpRes.status()).toBe(201);
      const otpBody = await otpRes.json() as { delivery: { mode: string; status: string; code?: string } };
      expect(otpBody.delivery).toEqual({ mode: 'sms', status: 'sent' });
      expect(otpBody.delivery.code).toBeUndefined();

      await expect(dialog.getByTestId('auth-sms-sent')).toBeVisible();
      await expect(dialog.getByTestId('auth-resend-telegram')).toBeVisible();
      await expect(dialog.getByText(/Тестовый режим|Тестовый код|Тест режимі|Тест коды/)).toHaveCount(0);

      const smsList = await latestSmsFor(page.request, phone);
      expect(smsList.length).toBeGreaterThanOrEqual(1);
      const lastSms = smsList.at(-1)!;
      expect(lastSms.language).toBe(locale);
      expect(lastSms.code).toMatch(/^[0-9]{6}$/);

      await dialog.getByRole('textbox', { name: locale === 'ru' ? 'Код из 6 цифр' : '6 таңбалы код', exact: true }).fill(lastSms.code);
      await dialog.getByRole('button', { name: locale === 'ru' ? 'Войти' : 'Кіру', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText(morePhone(phone), { exact: true })).toBeVisible();

      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
      await cleanupPhones([phone]);
    }
  });
}

test('explicit Telegram reserve toggle sends 0 SMS calls and completes login, plus seller point_contact SMS flow', async ({ page }, testInfo) => {
  const errors = watchPageErrors(page, { allowAnonymous401: true });
  const tgUserPhone = smsAuthPhone(testInfo.project.name, 3);
  const extraPointPhone = smsAuthPhone(testInfo.project.name, 4);
  const tgId = testInfo.project.name === 'mobile' ? 885003 : 886003;
  await cleanupPhones([tgUserPhone, extraPointPhone]);

  try {
    await page.goto(`${SMS_AUTH_BASE_URL}/more`);
    await page.getByRole('button', { name: /^Войти/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('auth-fallback-telegram')).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Телефон', exact: true }).fill(tgUserPhone);

    const smsBefore = (await latestSmsFor(page.request, tgUserPhone)).length;
    const reqWait = page.waitForResponse((res) => res.url().endsWith('/api/auth/otp/request') && res.request().method() === 'POST');
    await dialog.getByTestId('auth-fallback-telegram').click();
    const otpRes = await reqWait;
    expect(otpRes.status()).toBe(201);
    const otpBody = await otpRes.json() as { delivery: { mode: string; status: string; botUrl: string } };
    expect(otpBody.delivery.mode).toBe('telegram');
    expect(otpBody.delivery.status).toBe('link_required');

    // Strictly ZERO SMS requests sent for explicit Telegram choice.
    const smsAfter = (await latestSmsFor(page.request, tgUserPhone)).length;
    expect(smsAfter).toBe(smsBefore);

    await expect(dialog.getByTestId('auth-telegram-link')).toBeVisible();
    const token = extractToken(otpBody.delivery.botUrl);
    await page.request.post(`${SMS_AUTH_BASE_URL}/api/integrations/telegram/webhook`, {
      headers: { 'x-telegram-bot-api-secret-token': E2E_TELEGRAM_WEBHOOK_SECRET },
      data: {
        update_id: tgId,
        message: {
          message_id: tgId,
          from: { id: tgId, is_bot: false },
          chat: { id: tgId, type: 'private' },
          text: `/start ${token}`,
        },
      },
    });
    await page.request.post(`${SMS_AUTH_BASE_URL}/api/integrations/telegram/webhook`, {
      headers: { 'x-telegram-bot-api-secret-token': E2E_TELEGRAM_WEBHOOK_SECRET },
      data: {
        update_id: tgId + 1,
        message: {
          message_id: tgId + 1,
          from: { id: tgId, is_bot: false },
          chat: { id: tgId, type: 'private' },
          contact: { phone_number: tgUserPhone, user_id: tgId },
        },
      },
    });

    const tgMessagesRes = await page.request.get(`${TELEGRAM_STUB_BASE_URL}/__messages?chat_id=${tgId}`);
    const { messages } = await tgMessagesRes.json() as { messages: Array<{ text: string }> };
    const tgCode = extractSixDigitCode(messages.at(-1)!.text);

    await dialog.getByRole('textbox', { name: 'Код из 6 цифр', exact: true }).fill(tgCode);
    await dialog.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(dialog).toBeHidden();

    // Seller setup + extra point phone verified via SMS!
    const setupRes = await page.request.post(`${SMS_AUTH_BASE_URL}/api/seller/setup`, {
      data: {
        seller: { displayName: 'SMS Продавец Е2Е' },
        location: { name: 'Точка SMS Е2Е', type: 'shop', addressText: 'ул. Сатпаева 12' },
      },
    });
    expect(setupRes.status()).toBe(201);
    const { seller } = await setupRes.json() as { seller: { locations: Array<{ id: string }> } };
    const locationId = seller.locations[0]!.id;

    const detailsRes = await page.request.put(`${SMS_AUTH_BASE_URL}/api/seller/locations/${locationId}/details`, {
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

    await page.goto(`${SMS_AUTH_BASE_URL}/seller/points`);
    await page.getByRole('button', { name: /Точка SMS Е2Е/ }).click();
    await expect(page.getByTestId('point-contact-telegram-fallback')).toBeVisible();
    await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    await expect(page.getByTestId('point-contact-sms-sent')).toBeVisible();

    const pointSms = (await latestSmsFor(page.request, extraPointPhone)).at(-1)!;
    expect(pointSms.code).toMatch(/^[0-9]{6}$/);

    await page.getByLabel('Код из 6 цифр').fill(pointSms.code);
    await page.getByRole('button', { name: 'Подтвердить номер', exact: true }).click();
    await expect(page.getByText('Номер подтверждён', { exact: true }).first()).toBeVisible();

    expect(errors).toEqual([]);
  } finally {
    await cleanupPhones([tgUserPhone, extraPointPhone]);
  }
});

for (const locale of ['ru', 'kk'] as const) {
  test(`zero horizontal overflow on SMS AuthModal at 360px and 320px + 200% (${locale})`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Narrow-viewport check runs on mobile project.');
    const phone = smsAuthPhone(testInfo.project.name, locale === 'ru' ? 5 : 6);
    await cleanupPhones([phone]);

    const ctx = await browser.newContext({ storageState: returningVisitorState });
    try {
      await setLocaleCookie(ctx, locale);
      const page = await ctx.newPage();
      await page.goto(`${SMS_AUTH_BASE_URL}/more`);
      await page.getByRole('button', { name: locale === 'ru' ? /^Войти/ : /^Кіру/ }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('auth-fallback-telegram')).toBeVisible();

      for (const width of [360, 320]) {
        await page.setViewportSize({ width, height: 800 });
        if (width === 320) {
          await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
        }
        const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
        expect(overflow, `${locale} ${width}px SMS AuthModal page overflow`).toBe(0);
        const dialogOverflow = await dialog.evaluate((el) => Math.max(0, el.scrollWidth - el.clientWidth));
        expect(dialogOverflow, `${locale} ${width}px SMS AuthModal dialog overflow`).toBe(0);
      }
    } finally {
      await ctx.close();
      await cleanupPhones([phone]);
    }
  });
}
