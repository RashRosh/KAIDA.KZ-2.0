import { expect, test } from '@playwright/test';
import { Pool } from 'pg';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { testDatabaseUrl } from '../integration/database';

const baseURL = 'http://127.0.0.1:3100';
const GEO = { latitude: 43.238949, longitude: 76.889709 };

function fixture(projectName: string) {
  const suffix = projectName === 'mobile' ? '71' : '72';
  return {
    userId: `50000000-0000-4000-8000-0000000020${suffix}`,
    phone: `+770000020${suffix}`,
    sessionId: `51000000-0000-4000-8000-0000000020${suffix}`,
    token: `ux2-browser-session-${projectName}`,
    publicPhone: projectName === 'mobile' ? '+77000002771' : '+77000002772',
  };
}

async function cleanup(pool: Pool, userId: string, phone: string) {
  await pool.query('DELETE FROM seller_change_items WHERE change_set_id IN (SELECT cs.id FROM seller_change_sets cs JOIN sellers s ON s.id=cs.seller_id WHERE s.owner_user_id=$1)', [userId]);
  await pool.query('DELETE FROM seller_change_sets WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [userId]);
  await pool.query('DELETE FROM offers WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [userId]);
  await pool.query('DELETE FROM locations WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [userId]);
  await pool.query('DELETE FROM seller_verified_phones WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [userId]);
  await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [userId]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [userId]);
  await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
  await pool.query('DELETE FROM users WHERE id=$1 OR phone_e164=$2', [userId, phone]);
}

async function authenticate(page: import('@playwright/test').Page, projectName: string) {
  const identity = fixture(projectName);
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  await cleanup(pool, identity.userId, identity.phone);
  const createdAt = new Date('2026-09-15T18:00:00.000Z');
  const expiresAt = new Date('2030-09-15T18:00:00.000Z');
  await pool.query('INSERT INTO users (id,phone_e164,created_at) VALUES ($1,$2,$3)', [identity.userId, identity.phone, createdAt]);
  await pool.query('INSERT INTO auth_sessions (id,user_id,token_digest,created_at,expires_at) VALUES ($1,$2,$3,$4,$5)', [identity.sessionId, identity.userId, digestSessionToken(identity.token), createdAt, expiresAt]);
  await page.context().addCookies([{ name: 'kaida_session', value: identity.token, url: baseURL, httpOnly: true, sameSite: 'Lax' }]);
  return { ...identity, pool };
}

test('UX2 first setup remains resumable inside the permanent Trading Points workspace', async ({ page }, testInfo) => {
  const auth = await authenticate(page, testInfo.project.name);
  const pointName = `UX2 ${testInfo.project.name} point`;
  try {
    // Seller cabinet: trading points and contacts are separate destinations (seller-cabinet-overview).
    await page.goto('/seller/points');
    await expect(page.getByRole('heading', { name: 'Новая торговая точка', level: 1 })).toBeVisible();

    const name = page.getByLabel(/Имя продавца/);
    const locationName = page.getByLabel('Название точки');
    const locationType = page.getByLabel('Тип торговой точки');
    const address = page.getByLabel('Адрес');
    await expect(name).toBeVisible();
    await expect(locationName).toHaveAttribute('required', '');
    await expect(locationType).toHaveAttribute('required', '');
    await expect(address).toHaveAttribute('required', '');
    await expect(address).toHaveAttribute('autocomplete', 'street-address');

    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }

    await name.fill(`UX2 ${testInfo.project.name} seller`);
    await locationName.fill(pointName);
    await locationType.selectOption('shop');
    await address.fill(`Алматы, UX2 ${testInfo.project.name} address`);
    const save = page.getByRole('button', { name: 'Сохранить точку' });
    expect(Math.round((await save.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    await save.click();

    const tradingPointCard = page.locator('[data-testid^="trading-point-"]');
    await expect(page.getByRole('heading', { name: 'Мои точки', level: 1 })).toBeVisible();
    await expect(tradingPointCard.getByText(pointName, { exact: true })).toBeVisible();
    await expect(page.getByText('Местоположение не задано', { exact: true })).toBeVisible();

    // point-contacts-hours: contacts live in the point form; a new number stays unverified until its code.
    await page.getByRole('button', { name: `Изменить торговую точку ${pointName}` }).click();
    await page.getByLabel('Телефон', { exact: true }).fill(auth.publicPhone);
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(page.getByText('Торговая точка сохранена.', { exact: true })).toBeVisible();
    await expect(tradingPointCard.getByText('ждёт подтверждения')).toBeVisible();
    // AI-S12A / AI-S13: the point screen shows the saved number waiting for its code.
    await page.getByRole('button', { name: `Изменить торговую точку ${pointName}` }).click();
    // seller-ai-text-real-parser §18: one display format for every number.
    const shown = (e164: string) => `+7\u00a0${e164.slice(2, 5)}\u00a0${e164.slice(5, 8)}\u00a0${e164.slice(8, 10)}\u00a0${e164.slice(10, 12)}`;
    const formMain = page.locator('.kaida-desktop-main');
    await expect(formMain.getByText(`Телефон: ${shown(auth.publicPhone)}`)).toBeVisible();
    await expect(formMain.getByText('Не подтверждён — покупатели его не видят')).toBeVisible();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();

    await page.reload();
    await page.goto('/seller/points');
    await expect(tradingPointCard.getByText(pointName, { exact: true })).toBeVisible();
    await expect(page.getByText('Местоположение не задано', { exact: true })).toBeVisible();

    await page.context().grantPermissions(['geolocation'], { origin: baseURL });
    await page.context().setGeolocation(GEO);
    const saveMutation = page.waitForResponse((response) => /\/api\/seller\/locations\/[0-9a-f-]+$/.test(response.url()) && response.request().method() === 'PUT');
    await page.getByRole('button', { name: `Изменить торговую точку ${pointName}` }).click();
    await page.getByRole('button', { name: /^Я сейчас здесь/ }).click();
    await expect(page.locator('.kaida-desktop-main').getByText('Точка отмечена в черновике')).toBeVisible();
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    expect((await saveMutation).status()).toBe(200);
    await expect(page.getByText('Торговая точка сохранена.', { exact: true }).first()).toBeVisible();

    await page.reload();
    await expect(page.getByText('Местоположение не задано', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: `Изменить торговую точку ${pointName}` }).click();
    await expect(page.getByRole('button', { name: /^Я сейчас здесь/ })).toBeVisible();
    // With a point but no cards yet, «Моя витрина» is the empty state with one action (seller-showcase-editor).
    await page.goto('/seller');
    await expect(page.getByRole('heading', { name: 'Покажите товары покупателям рядом' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Добавить товар' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await cleanup(auth.pool, auth.userId, auth.phone);
    await auth.pool.end();
  }
});
