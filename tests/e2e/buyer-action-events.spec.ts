import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDatabase } from '../../src/db/client';
import { testDatabaseUrl } from '../integration/database';

// buyer-action-events (docs/slices/buyer-action-events): a buyer's tap on «Маршрут» or a contact button is recorded once, the
// links themselves behave as before, and the Seller's preview records nothing. Events are read straight from the test database.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'The current delivery gate is mobile + Russian.');
});

// one shared Offer: the tests must not clear each other's events
test.describe.configure({ mode: 'serial' });

let connection: ReturnType<typeof createDatabase>;
const marker = Array.from(randomBytes(8), (byte) => String.fromCharCode(97 + (byte % 26))).join('');
const productName = `Actprod ${marker}`;
const productId = randomUUID();
const sellerId = randomUUID();
const locationId = randomUUID();
const offerId = randomUUID();
const phone = '+77015550991';
const whatsapp = '+77015550992';

test.beforeAll(async () => {
  connection = createDatabase(testDatabaseUrl());
  await connection.pool.query('INSERT INTO products (id,name) VALUES ($1,$2)', [productId, productName]);
  await connection.pool.query('INSERT INTO sellers (id,display_name,contact_phone_e164) VALUES ($1,$2,$3)', [sellerId, `Act seller ${marker}`, phone]);
  await connection.pool.query('INSERT INTO seller_verified_phones (seller_id,phone_e164,verified_at) VALUES ($1,$2,now()),($1,$3,now())', [sellerId, phone, whatsapp]);
  await connection.pool.query(
    "INSERT INTO locations (id,seller_id,name,address_text,type,latitude,longitude,phone_e164,whatsapp_phone_e164,telegram_username,telegram_verified_at) VALUES ($1,$2,$3,'Act address','shop',43.238949,76.889709,$4,$5,$6,now())",
    [locationId, sellerId, `Act point ${marker}`, phone, whatsapp, `act${marker}`],
  );
  // seller-tg-contact (D-1 = A): a point's Telegram is public only as the Seller's bot-linked, recently checked contact.
  await connection.pool.query(
    'INSERT INTO seller_telegram_contacts (seller_id,telegram_user_id,telegram_username,linked_at,username_checked_at,updated_at) VALUES ($1,$2,$3,now(),now(),now())',
    [sellerId, 7700991001, `act${marker}`],
  );
  await connection.pool.query(
    `INSERT INTO offers (id,product_id,seller_id,location_id,price_amount,price_currency,price_unit_code,status,last_confirmed_at,created_at,updated_at,title,title_search,card_id)
     VALUES ($1,$2,$3,$4,'1000','KZT','kg','active',now(),now(),now(),$5,lower($5),gen_random_uuid())`,
    [offerId, productId, sellerId, locationId, productName],
  );
});

test.afterAll(async () => {
  await connection.pool.query('DELETE FROM buyer_action_events WHERE offer_id = $1', [offerId]);
  await connection.pool.query('DELETE FROM offers WHERE seller_id = $1', [sellerId]);
  await connection.pool.query('DELETE FROM locations WHERE seller_id = $1', [sellerId]);
  await connection.pool.query('DELETE FROM seller_verified_phones WHERE seller_id = $1', [sellerId]);
  await connection.pool.query('DELETE FROM sellers WHERE id = $1', [sellerId]);
  await connection.pool.query('DELETE FROM products WHERE id = $1', [productId]);
  await connection.pool.end();
});

test.beforeEach(async ({ context }) => {
  await connection.pool.query('DELETE FROM buyer_action_events WHERE offer_id = $1', [offerId]);
  // the external targets are never really opened from the tests
  await context.route(/^https:\/\/(2gis\.kz|go\.2gis\.com|2gis\.ru|wa\.me|t\.me)\//, (route) => route.fulfill({ status: 200, body: 'external' }));
});

const rows = async () => (await connection.pool.query('SELECT action, channel, surface, origin, location_id, seller_id, occurred_at FROM buyer_action_events WHERE offer_id = $1 ORDER BY action, channel', [offerId])).rows;
const count = async () => (await rows()).length;

async function openResults(page: Page) {
  await page.goto('/');
  const field = page.getByRole('searchbox', { name: 'Какой товар ищете?' });
  await field.fill(productName);
  await field.press('Enter');
  const card = page.locator('article', { has: page.getByRole('link', { name: productName }) });
  await expect(card).toBeVisible();
  return card;
}

// A contact tap must not leave the page: tel: is stopped in the browser only after the click handler has run.
async function tapWithoutLeaving(page: Page, link: ReturnType<Page['locator']>) {
  await link.evaluate((element) => element.addEventListener('click', (event) => event.preventDefault(), { once: true }));
  await link.click();
}

async function openOfferFromResults(page: Page) {
  const card = await openResults(page);
  // Marketplace UI v5: Route and contacts moved off the search card onto Offer Detail (/offers/[id]).
  await expect(card.getByRole('link', { name: /Маршрут до/ })).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'Позвонить продавцу' })).toHaveCount(0);
  await card.getByRole('link', { name: productName }).click();
  await expect(page).toHaveURL(new RegExp(`/offers/${offerId}$`));
}

test('from results into Offer detail, «Маршрут» and each contact are one event each; the links are unchanged', async ({ page }) => {
  await openOfferFromResults(page);
  const routeLink = page.getByRole('link', { name: /Маршрут до/ });
  await expect(routeLink).toHaveAttribute('href', `/api/offers/${offerId}/route`);
  await expect(routeLink).toHaveAttribute('target', '_blank');
  const call = page.getByRole('link', { name: 'Позвонить продавцу' });
  await expect(call).toHaveAttribute('href', `tel:${phone}`);
  const whatsappLink = page.getByRole('link', { name: /WhatsApp/ });
  await expect(whatsappLink).toHaveAttribute('href', `https://wa.me/${whatsapp.slice(1)}`);
  const telegramLink = page.getByRole('link', { name: /Telegram/ });
  await expect(telegramLink).toHaveAttribute('href', `https://t.me/act${marker}`);
  const popup = page.waitForEvent('popup');
  await routeLink.click();
  await (await popup).close();
  await tapWithoutLeaving(page, call);
  await tapWithoutLeaving(page, whatsappLink);
  await tapWithoutLeaving(page, telegramLink);
  await expect.poll(count).toBe(4);
  const events = await rows();
  expect(events.map((event) => [event.action, event.channel, event.surface])).toEqual([
    ['contact', 'phone', 'offer'], ['contact', 'telegram', 'offer'], ['contact', 'whatsapp', 'offer'], ['route', null, 'offer'],
  ]);
  for (const event of events) {
    expect(event).toMatchObject({ origin: 'test', location_id: locationId, seller_id: sellerId });
    expect(new Date(event.occurred_at).getTime() % 3_600_000).toBe(0);
  }
});

test('a double tap within 10 s is one event', async ({ page }) => {
  await openOfferFromResults(page);
  const call = page.getByRole('link', { name: 'Позвонить продавцу' });
  await tapWithoutLeaving(page, call);
  await tapWithoutLeaving(page, call);
  await expect.poll(count).toBe(1);
  await page.waitForTimeout(600);
  expect(await count()).toBe(1);
});

test('on the Offer page the bottom «Построить маршрут» and the contacts are recorded as `offer`', async ({ page }) => {
  await page.goto(`/offers/${offerId}`);
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Маршрут до/ }).click();
  await (await popup).close();
  await tapWithoutLeaving(page, page.getByRole('link', { name: 'Позвонить продавцу' }));
  await expect.poll(count).toBe(2);
  expect((await rows()).map((event) => [event.action, event.channel, event.surface])).toEqual([['contact', 'phone', 'offer'], ['route', null, 'offer']]);
});

test('the Seller\'s preview of the Offer records nothing', async ({ page }) => {
  await page.goto(`/offers/${offerId}?preview=1`);
  await tapWithoutLeaving(page, page.getByRole('link', { name: 'Позвонить продавцу' }));
  await page.waitForTimeout(800);
  expect(await count()).toBe(0);
});
