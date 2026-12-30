import { expect, test } from '@playwright/test';
import { Pool } from 'pg';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { testDatabaseUrl } from '../integration/database';
import { openOffer } from './buyer-helpers';
import { proposeNewOffer } from './offer-editor-helpers';

const baseURL = 'http://127.0.0.1:3100';

function ids(projectName: string) {
  const suffix = projectName === 'mobile' ? '61' : '62';
  return {
    userId: `50000000-0000-4000-8000-0000000012${suffix}`,
    phone: `+770000012${suffix}`,
    sessionId: `51000000-0000-4000-8000-0000000012${suffix}`,
    token: `s12-browser-session-${projectName}`,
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
  const identity = ids(projectName);
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  await cleanup(pool, identity.userId, identity.phone);
  const createdAt = new Date('2026-09-14T08:00:00.000Z');
  const expiresAt = new Date('2030-09-14T08:00:00.000Z');
  await pool.query('INSERT INTO users (id,phone_e164,created_at) VALUES ($1,$2,$3)', [identity.userId, identity.phone, createdAt]);
  await pool.query('INSERT INTO auth_sessions (id,user_id,token_digest,created_at,expires_at) VALUES ($1,$2,$3,$4,$5)', [identity.sessionId, identity.userId, digestSessionToken(identity.token), createdAt, expiresAt]);
  await page.context().addCookies([{ name: 'kaida_session', value: identity.token, url: baseURL, httpOnly: true, sameSite: 'Lax' }]);
  return { ...identity, pool };
}

async function makeBuyerEligible(pool: Pool, userId: string, projectName: string) {
  const contactPhone = projectName === 'mobile' ? '+77000001263' : '+77000001264';
  const seller = await pool.query(
    'UPDATE sellers SET contact_phone_e164=$2 WHERE owner_user_id=$1 RETURNING id',
    [userId, contactPhone],
  );
  expect(seller.rows).toHaveLength(1);
  const location = await pool.query(
    'UPDATE locations SET latitude=$2,longitude=$3 WHERE seller_id=$1 RETURNING id',
    [seller.rows[0].id, 43.238949, 76.889709],
  );
  expect(location.rows).toHaveLength(1);
}

async function createOffer(page: import('@playwright/test').Page, product: string, amount: string, comment: string) {
  await proposeNewOffer(page, { product, price: amount, unit: 'kg', comment });
  await page.getByRole('button', { name: /^(Подтвердить и опубликовать|Опубликовать|Опубликовать без фото)$/ }).click();
  await expect(page).toHaveURL(/\/seller(\?.*)?$/);
}

async function search(page: import('@playwright/test').Page, query: string) {
  await page.goto('/');
  await page.getByLabel('Какой товар ищете?').fill(query);
  await page.getByLabel('Какой товар ищете?').press('Enter');
}

// B01 shows the point, not the seller; the comment is read on the offer page (B02).
function sellerOfferCard(page: import('@playwright/test').Page, pointName: string) {
  return page.locator('article').filter({ hasText: pointName });
}

async function expectOfferComment(page: import('@playwright/test').Page, card: import('@playwright/test').Locator, product: string, comment: string, absent: string) {
  await openOffer(card, product);
  await expect(page.getByTestId('offer-comment').getByText(comment, { exact: true })).toBeVisible();
  await expect(page.getByText(absent, { exact: true })).toHaveCount(0);
}

test('Seller reviews and confirms several Offer changes as one persisted batch', async ({ page }, testInfo) => {
  const auth = await authenticate(page, testInfo.project.name);
  const sellerName = `S12 E2E ${testInfo.project.name}`;
  const pointName = `S12 E2E точка ${testInfo.project.name}`;
  try {
    await page.goto('/seller/points');
    await page.getByLabel(/Имя продавца/).fill(sellerName);
    await page.getByLabel('Название точки').fill(pointName);
    await page.getByLabel('Тип торговой точки').selectOption('shop');
    await page.getByLabel('Адрес').fill('Алматы, S12 E2E адрес');
    await page.getByRole('button', { name: 'Сохранить точку' }).click();
    await expect(page.getByRole('heading', { name: 'Мои точки', level: 1 })).toBeVisible();
    await expect(page.getByText('Местоположение не задано', { exact: true }).first()).toBeVisible();

    await makeBuyerEligible(auth.pool, auth.userId, testInfo.project.name);
    await createOffer(page, 'Баранина', '4200.00', 'S12 старая баранина');
    await createOffer(page, 'Говядина', '3500.00', 'S12 старая говядина');

    await page.goto('/seller/batch');
    await page.getByTestId('batch-mode-manage').click();
    const first = page.getByTestId('batch-item-0');
    await first.getByLabel('Действие').selectOption('update_offer');
    await first.getByLabel('Предложение', { exact: true }).selectOption({ label: 'Баранина · активно' });
    await first.getByLabel('Цена, ₸').fill('4600.00');
    await first.getByLabel('Комментарий продавца').fill('S12 новая баранина');

    const second = page.getByTestId('batch-item-1');
    await second.getByLabel('Действие').selectOption('deactivate_offer');
    await second.getByLabel('Предложение', { exact: true }).selectOption({ label: 'Говядина · активно' });
    await page.getByTestId('batch-submit').click();

    await expect(page).toHaveURL(/\/seller\/change-sets\/[0-9a-f-]+$/);
    // One confirmation page lists both changes in seller words (seller-cabinet-overview S-10, grouped per Track D).
    await expect(page.getByRole('heading', { name: 'Изменённые товары · 1' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Скрываемые с витрины · 1' })).toBeVisible();
    const reviewUrl = page.url();
    await page.reload();
    await expect(page.getByText('S12 новая баранина', { exact: true })).toBeVisible();

    await search(page, 'баранина');
    const oldLambCard = sellerOfferCard(page, pointName);
    await expect(oldLambCard).toHaveCount(1);
    await expectOfferComment(page, oldLambCard, 'Баранина', 'S12 старая баранина', 'S12 новая баранина');

    await search(page, 'говядина');
    const oldBeefCard = sellerOfferCard(page, pointName);
    await expect(oldBeefCard).toHaveCount(1);
    await openOffer(oldBeefCard, 'Говядина');
    await expect(page.getByTestId('offer-comment').getByText('S12 старая говядина', { exact: true })).toBeVisible();

    await page.goto(reviewUrl);
    await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    await expect(page).toHaveURL(/\/seller(\?.*)?$/);
    await expect(page.getByRole('status').filter({ hasText: 'Изменения применены' })).toBeVisible();

    await search(page, 'баранина');
    const newLambCard = sellerOfferCard(page, pointName);
    await expect(newLambCard).toHaveCount(1);
    await expectOfferComment(page, newLambCard, 'Баранина', 'S12 новая баранина', 'S12 старая баранина');

    await search(page, 'говядина');
    await expect(sellerOfferCard(page, 'Тестовая мясная точка')).toHaveCount(1);
    await expect(sellerOfferCard(page, pointName)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await cleanup(auth.pool, auth.userId, auth.phone);
    await auth.pool.end();
  }
});
