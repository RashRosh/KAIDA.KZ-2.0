import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { testDatabaseUrl } from '../integration/database';
import { setLocaleCookie } from './buyer-helpers';
import { E2E_TELEGRAM_BOT_USERNAME, E2E_TELEGRAM_WEBHOOK_SECRET, PILOT_AUTH_BASE_URL, TELEGRAM_STUB_BASE_URL } from './pilot-auth-e2e';

// seller-tg-contact §12 (E2E, production build): the Seller links Telegram through the KAIDA bot on the Telegram-mode
// server (3102) against the loopback Bot API stub (0 external calls), shows it on one point, the buyer gets
// https://t.me/<username> on B08 and /points/[id], «Обновить сейчас» follows a username change by the stable id, a vanished
// username hides the button, disconnect removes it. The default server (3100) says the connection is unavailable.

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
  return {
    userId: `c9420e2e-000${p}-4000-8000-0000000000${String(slot).padStart(2, '0')}`,
    sellerId: `c9420e2e-100${p}-4000-8000-0000000000${String(slot).padStart(2, '0')}`,
    locationId: `c9420e2e-200${p}-4000-8000-0000000000${String(slot).padStart(2, '0')}`,
    offerId: `c9420e2e-300${p}-4000-8000-0000000000${String(slot).padStart(2, '0')}`,
    phone: `+7700944${p}0${String(slot).padStart(2, '0')}`,
    token: `seller-tg-contact-e2e-${project}-${slot}`,
    tgId: 8_840_000 + p * 100 + slot,
    pointName: `Телеграм-точка ${project} ${slot}`,
  };
}
type Identity = ReturnType<typeof identity>;

async function cleanup(who: Identity) {
  await withPool(async (pool) => {
    await pool.query('DELETE FROM offers WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM locations WHERE seller_id=$1', [who.sellerId]);
    await pool.query('DELETE FROM sellers WHERE id=$1', [who.sellerId]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [who.userId]);
    await pool.query('DELETE FROM users WHERE id=$1 OR phone_e164=$2', [who.userId, who.phone]);
  });
}

// A signed-in Seller with one point and one buyer-visible Offer.
async function seedSeller(page: Page, who: Identity, baseURL: string) {
  await cleanup(who);
  await withPool(async (pool) => {
    await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,now())', [who.userId, who.phone]);
    await pool.query("INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1,$2,$3,now(),now() + interval '1 day')", [randomUUID(), who.userId, digestSessionToken(who.token)]);
    await pool.query("INSERT INTO sellers (id, display_name, owner_user_id) VALUES ($1,'Телеграм продавец',$2)", [who.sellerId, who.userId]);
    await pool.query("INSERT INTO locations (id, seller_id, name, address_text, type, latitude, longitude, opening_hours_needs_review) VALUES ($1,$2,$3,'Алматы, ул. Абая, 10','shop',43.238949,76.889709,false)", [who.locationId, who.sellerId, who.pointName]);
    await pool.query(`INSERT INTO offers (id, seller_id, location_id, status, last_confirmed_at, title, title_search, card_id, price_amount, price_currency, price_unit_code)
      VALUES ($1,$2,$3,'active',now(),'Груши телеграм','груши телеграм',$1,1000,'KZT','kg')`, [who.offerId, who.sellerId, who.locationId]);
  });
  await page.context().addCookies([{ name: 'kaida_session', value: who.token, url: baseURL, httpOnly: true, sameSite: 'Lax' }]);
}

async function pressStart(request: APIRequestContext, who: Identity, botUrl: string, username: string | null) {
  const token = /\?start=(pc_[A-Za-z0-9_-]+)$/.exec(botUrl)![1]!;
  const response = await request.post(`${PILOT_AUTH_BASE_URL}/api/integrations/telegram/webhook`, {
    headers: { 'x-telegram-bot-api-secret-token': E2E_TELEGRAM_WEBHOOK_SECRET },
    data: {
      update_id: who.tgId,
      message: { message_id: who.tgId, from: { id: who.tgId, is_bot: false, ...(username ? { username } : {}) }, chat: { id: who.tgId, type: 'private' }, text: `/start ${token}` },
    },
  });
  expect(response.status()).toBe(200);
}

// The 1-per-minute guard of «Обновить сейчас» counts from the last change; the test moves it back instead of waiting.
const allowRefresh = (who: Identity) => withPool((pool) => pool.query("UPDATE seller_telegram_contacts SET updated_at = updated_at - interval '2 minutes' WHERE seller_id=$1", [who.sellerId]));

async function stubUser(request: APIRequestContext, who: Identity, username: string | null) {
  expect((await request.post(`${TELEGRAM_STUB_BASE_URL}/__users`, { data: { id: who.tgId, username, status: 'ok' } })).ok()).toBe(true);
}

async function openPoint(page: Page, who: Identity) {
  await page.goto(`${PILOT_AUTH_BASE_URL}/seller/points`);
  await page.getByRole('button', { name: `Изменить торговую точку ${who.pointName}` }).click();
  await expect(page.getByTestId('telegram-contact-block')).toBeVisible();
}

async function expectBuyerTelegram(page: Page, who: Identity, username: string | null) {
  const offerLink = page.getByRole('link', { name: 'Написать в Telegram', exact: true });
  await page.goto(`${PILOT_AUTH_BASE_URL}/points/${who.locationId}`);
  await expect(page.getByText('Груши телеграм').first()).toBeVisible();
  const pointLink = page.getByTestId('point-storefront-contacts').getByRole('link', { name: 'Написать в Telegram', exact: true });
  if (username === null) {
    await expect(pointLink).toHaveCount(0);
    await page.goto(`${PILOT_AUTH_BASE_URL}/offers/${who.offerId}`);
    await expect(page.getByText('Груши телеграм').first()).toBeVisible();
    await expect(offerLink).toHaveCount(0);
    await expect(page.locator('a[href^="tg:"]')).toHaveCount(0);
    return;
  }
  await expect(pointLink).toHaveAttribute('href', `https://t.me/${username}`);
  await page.goto(`${PILOT_AUTH_BASE_URL}/offers/${who.offerId}`);
  await expect(offerLink).toHaveAttribute('href', `https://t.me/${username}`);
  await expect(page.locator('a[href^="tg:"]')).toHaveCount(0);
  expect(await page.content()).not.toContain(String(who.tgId));
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test('RU: link through the bot, show on a point, buyer t.me link, refresh by stable id, vanished username, disconnect', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const who = identity(testInfo.project.name, 1);
  const errors = watchPageErrors(page);
  await seedSeller(page, who, PILOT_AUTH_BASE_URL);
  try {
    await openPoint(page, who);
    const block = page.getByTestId('telegram-contact-block');
    const whyBot = block.getByTestId('telegram-why-bot');
    await expect(whyBot.locator('summary')).toHaveText('Зачем нужен бот');
    await whyBot.locator('summary').click();
    await expect(block.getByText('Покупатели смогут написать вам в Telegram.', { exact: false })).toBeVisible();
    await expect(page.getByLabel('Telegram', { exact: true })).toHaveCount(0);

    const linkResponse = page.waitForResponse((response) => response.url().endsWith('/api/seller/telegram-contact/link') && response.request().method() === 'POST');
    await block.getByRole('button', { name: 'Подключить Telegram' }).click();
    const { link } = await (await linkResponse).json() as { link: { botUrl: string } };
    expect(link.botUrl).toMatch(new RegExp(`^https://t\\.me/${E2E_TELEGRAM_BOT_USERNAME}\\?start=pc_[A-Za-z0-9_-]{43}$`));
    const botLink = block.getByRole('link', { name: 'Открыть бота KAIDA' });
    await expect(botLink).toHaveAttribute('href', link.botUrl);
    await expect(botLink).toHaveAttribute('target', '_blank');

    await pressStart(page.request, who, link.botUrl, 'Shop_One');
    const botReply = await (await page.request.get(`${TELEGRAM_STUB_BASE_URL}/__messages?chat_id=${who.tgId}`)).json() as { messages: Array<{ text: string }> };
    expect(botReply.messages.at(-1)!.text).toBe('Telegram @shop_one подключён к KAIDA.KZ. Вернитесь в кабинет и выберите точки, где показывать Telegram.');
    // The cabinet notices the Start by itself (polling every 3 s).
    await expect(block.getByTestId('telegram-status')).toHaveText('Подключён @shop_one', { timeout: 15_000 });
    const showSwitch = block.getByRole('switch', { name: /Показывать в\s+этой точке/ });
    await expect(showSwitch).toHaveAttribute('aria-checked', 'false');
    await expectNoOverflow(page);
    await showSwitch.click();
    await expect(showSwitch).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(page.getByText('Торговая точка сохранена.', { exact: true })).toBeVisible();

    await expectBuyerTelegram(page, who, 'shop_one');

    // The account renames itself in Telegram: «Обновить сейчас» reads it by the stable id.
    await stubUser(page.request, who, 'Shop_Two');
    await allowRefresh(who);
    await openPoint(page, who);
    await block.getByRole('button', { name: 'Обновить сейчас' }).click();
    await expect(block.getByTestId('telegram-status')).toHaveText('Подключён @shop_two');
    await expect(block.getByRole('switch', { name: /Показывать в\s+этой точке/ })).toHaveAttribute('aria-checked', 'true');
    // A second press within a minute is refused calmly.
    await block.getByRole('button', { name: 'Обновить сейчас' }).click();
    await expect(block.getByText('Обновлять можно раз в минуту. Попробуйте чуть позже.', { exact: false })).toBeVisible();
    await expectBuyerTelegram(page, who, 'shop_two');

    // The username is removed in Telegram: the buyer button disappears, the Seller is told why.
    await stubUser(page.request, who, null);
    await allowRefresh(who);
    await openPoint(page, who);
    await block.getByRole('button', { name: 'Обновить сейчас' }).click();
    await expect(block.getByTestId('telegram-no-username')).toBeVisible();
    await expectNoOverflow(page);
    await expectBuyerTelegram(page, who, null);

    // It comes back by itself after the next successful check; disconnect removes it everywhere.
    await stubUser(page.request, who, 'shop_three');
    await allowRefresh(who);
    await openPoint(page, who);
    await block.getByRole('button', { name: 'Обновить сейчас' }).click();
    await expect(block.getByTestId('telegram-status')).toHaveText('Подключён @shop_three');
    await expectBuyerTelegram(page, who, 'shop_three');
    await openPoint(page, who);
    await block.getByRole('button', { name: 'Отключить Telegram' }).click();
    await expect(block.getByRole('button', { name: 'Подключить Telegram' })).toBeVisible();
    await expectBuyerTelegram(page, who, null);

    // The only browser error is the deliberate 429 of the second «Обновить сейчас» within a minute.
    expect(errors.filter((error) => !error.includes('status of 429 (Too Many Requests)'))).toEqual([]);
    expect(errors.filter((error) => error.includes('429'))).toHaveLength(1);
  } finally {
    await cleanup(who);
  }
});

test('KK at 360 px and 320 px + 200 %: the Telegram block fits, linked state and switch in Kazakh', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  test.skip(testInfo.project.name !== 'mobile', 'Narrow layouts are a mobile check.');
  const who = identity(testInfo.project.name, 2);
  const errors = watchPageErrors(page);
  await setLocaleCookie(page.context(), 'kk');
  await page.context().addCookies([{ name: 'kaida_locale', value: 'kk', url: PILOT_AUTH_BASE_URL, sameSite: 'Lax' }]);
  await seedSeller(page, who, PILOT_AUTH_BASE_URL);
  try {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`${PILOT_AUTH_BASE_URL}/seller/points`);
    await page.locator('button[aria-label*="' + who.pointName + '"]').first().click();
    const block = page.getByTestId('telegram-contact-block');
    const connect = block.getByRole('button', { name: 'Telegram қосу' });
    await expect(connect).toBeVisible();
    expect(Math.round((await connect.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    await expectNoOverflow(page);

    const linkResponse = page.waitForResponse((response) => response.url().endsWith('/api/seller/telegram-contact/link'));
    await connect.click();
    const { link } = await (await linkResponse).json() as { link: { botUrl: string } };
    await expect(block.getByRole('link', { name: 'KAIDA ботын ашу' })).toBeVisible();
    await pressStart(page.request, who, link.botUrl, 'kk_shop_one');
    const botReply = await (await page.request.get(`${TELEGRAM_STUB_BASE_URL}/__messages?chat_id=${who.tgId}`)).json() as { messages: Array<{ text: string }> };
    expect(botReply.messages.at(-1)!.text).toBe('Telegram @kk_shop_one KAIDA.KZ-ке қосылды. Кабинетке оралып, Telegram көрсетілетін нүктелерді таңдаңыз.');
    await expect(block.getByTestId('telegram-status')).toHaveText('@kk_shop_one қосылды', { timeout: 15_000 });
    const showSwitch = block.getByRole('switch', { name: /Осы нүктеде көрсету/ });
    await expect(showSwitch).toBeVisible();
    expect(Math.round((await showSwitch.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    await expect(block.getByRole('button', { name: 'Қазір жаңарту' })).toBeVisible();
    await expectNoOverflow(page);

    await page.setViewportSize({ width: 320, height: 800 });
    await page.addStyleTag({ content: 'html{font-size:32px!important}' });
    await block.scrollIntoViewIfNeeded();
    await expectNoOverflow(page);
    const blockBox = (await block.boundingBox())!;
    expect(blockBox.x + blockBox.width).toBeLessThanOrEqual(321);
    expect(errors).toEqual([]);
  } finally {
    await cleanup(who);
  }
});
