import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { handleTelegramWebhookUpdate } from '../../src/modules/identity/delivery/telegram-webhook';
import { listOwnedPointDetails, replaceOwnedPointDetails } from '../../src/modules/locations/details/point-details.application';
import { templateOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import { getBuyerOffer } from '../../src/modules/search/application/get-buyer-offer';
import { getBuyerPointStorefront } from '../../src/modules/search/application/get-buyer-point-storefront';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import {
  createTelegramContactLink,
  disconnectTelegramContact,
  readTelegramContact,
  refreshTelegramContact,
  type TelegramContactBot,
} from '../../src/modules/sellers/telegram-contact/telegram-contact.application';
import { GET as contactGet, DELETE as contactDelete } from '../../src/app/api/seller/telegram-contact/route';
import { POST as linkPost } from '../../src/app/api/seller/telegram-contact/link/route';
import { POST as refreshPost } from '../../src/app/api/seller/telegram-contact/refresh/route';
import { PUT as detailsPut } from '../../src/app/api/seller/locations/[id]/details/route';
import { POST as webhookPost } from '../../src/app/api/integrations/telegram/webhook/route';
import { createTelegramBotStubState, handleTelegramStubRequest, type TelegramBotStubState } from '../support/telegram-bot-stub';
import { connectTestDatabase, testDatabaseUrl } from './database';

// seller-tg-contact: link through the KAIDA bot, stable Telegram id, D-1 = A (only bot-linked Telegram is public),
// D-2 = A (one link per Seller + per-point toggle, fan-out), D-3 = A (24 h re-check on cabinet open, manual refresh,
// any incoming message; 30-day staleness hides the buyer button). Telegram calls go only to an in-process loopback stub.
const BOT_TOKEN = '123456789:AAH_seller_tg_contact_stub_token_00';
const BOT_USERNAME = 'kaida_contact_test_bot';
const WEBHOOK_SECRET = 'seller_tg_contact_webhook_secret_0123456789';
const IDENTITY_SECRET_HEX = '3333333333333333333333333333333333333333333333333333333333333333';
const TG = { one: 7_700_420_001, two: 7_700_420_002 };

const OWNERS = {
  a: { id: 'c9420100-0000-4000-8000-000000000001', phone: '+77000942101', token: 'seller-tg-contact-session-a' },
  b: { id: 'c9420100-0000-4000-8000-000000000002', phone: '+77000942102', token: 'seller-tg-contact-session-b' },
  buyer: { id: 'c9420100-0000-4000-8000-000000000003', phone: '+77000942103', token: 'seller-tg-contact-session-buyer' },
};

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
let stubServer: Server;
let stubPort: number;
let stub: TelegramBotStubState;
let bot: TelegramContactBot;
let now: Date;
const clock = () => now;
const advance = (ms: number) => { now = new Date(now.getTime() + ms); };
const HOUR = 3_600_000;
const savedEnv = { ...process.env };

const details = { phone: null, whatsapp: null, openingHours: templateOpeningHours() };

async function cleanup() {
  const ids = Object.values(OWNERS).map((owner) => owner.id);
  const bySeller = 'SELECT id FROM sellers WHERE owner_user_id = ANY($1)';
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${bySeller})`, [ids]);
  await pool.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (${bySeller})`, [ids]);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${bySeller})`, [ids]);
  await pool.query('DELETE FROM sellers WHERE owner_user_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
}

async function makeUser(owner: { id: string; phone: string; token: string }) {
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,now())', [owner.id, owner.phone]);
  await pool.query("INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1,$2,$3,now(),now() + interval '1 day')",
    [randomUUID(), owner.id, digestSessionToken(owner.token)]);
}

// A Seller with two points (each with one buyer-visible Offer).
async function makeSeller(owner: { id: string; phone: string; token: string }, name: string) {
  await makeUser(owner);
  const seller = await setupSeller(owner.id, { seller: { displayName: name }, location: { name: `${name} 1`, type: 'shop', addressText: 'Алматы, 1' } }, { database: db });
  const second = randomUUID();
  await pool.query("INSERT INTO locations (id, seller_id, name, address_text, type) VALUES ($1,$2,$3,'Алматы, 2','market')", [second, seller.id, `${name} 2`]);
  const points = [seller.locations[0]!.id, second];
  const offerIds: string[] = [];
  for (const locationId of points) {
    const offerId = randomUUID();
    offerIds.push(offerId);
    await pool.query(`INSERT INTO offers (id, seller_id, location_id, status, last_confirmed_at, title, title_search, card_id, price_amount, price_currency, price_unit_code)
      VALUES ($1,$2,$3,'active',now(),'Груши','груши',$1,1000,'KZT','kg')`, [offerId, seller.id, locationId]);
  }
  return { sellerId: seller.id, points, offerIds };
}

const tokenOf = (botUrl: string) => /\?start=(pc_[A-Za-z0-9_-]+)$/.exec(botUrl)![1]!;

function start(telegramUserId: number, token: string | null, username?: string, chatType: 'private' | 'group' = 'private') {
  return handleTelegramWebhookUpdate({
    update_id: Math.floor(Math.random() * 1e6),
    message: {
      from: { id: telegramUserId, is_bot: false, ...(username === undefined ? {} : { username }) },
      chat: { id: chatType === 'private' ? telegramUserId : -100, type: chatType },
      text: token === null ? '/start' : `/start ${token}`,
    },
  }, { telegramConfig: bot, database: db, clock });
}

async function linkSeller(ownerId: string, telegramUserId: number, username?: string) {
  const link = await createTelegramContactLink(ownerId, { locale: 'ru', database: db, clock, bot });
  await start(telegramUserId, tokenOf(link.botUrl), username);
  return link;
}

const storefrontTelegram = async (locationId: string) =>
  (await getBuyerPointStorefront(locationId, { database: db, locale: 'ru', includeRating: false }))?.location.contacts?.telegramUsername;
const offerTelegram = async (offerId: string) =>
  (await getBuyerOffer(offerId, { database: db, locale: 'ru', includeRating: false }))?.location.contacts?.telegramUsername;
const pointUsernames = async (sellerId: string) =>
  (await pool.query('SELECT telegram_username FROM locations WHERE seller_id=$1 ORDER BY created_at, id', [sellerId])).rows.map((row) => row.telegram_username);

function request(url: string, method: string, token: string | null, body?: unknown) {
  return new NextRequest(`http://127.0.0.1:3100${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { cookie: `kaida_session=${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeAll(async () => {
  ({ db, pool } = await connectTestDatabase());
  stub = createTelegramBotStubState(BOT_TOKEN);
  stubServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value);
    const init: RequestInit = { method: req.method, headers };
    if (req.method !== 'GET' && req.method !== 'HEAD') init.body = Buffer.concat(chunks);
    const response = await handleTelegramStubRequest(new Request(`http://127.0.0.1:${stubPort}${req.url}`, init), stub);
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', () => {
    const address = stubServer.address();
    stubPort = typeof address === 'object' && address ? address.port : 0;
    resolve();
  }));
  bot = { botToken: BOT_TOKEN, botUsername: BOT_USERNAME, apiBaseUrl: new URL(`http://127.0.0.1:${stubPort}`) };
  Object.assign(process.env, {
    DATABASE_URL: testDatabaseUrl(),
    IDENTITY_OTP_HMAC_SECRET_HEX: IDENTITY_SECRET_HEX,
    IDENTITY_COOKIE_SECURE: 'false',
    IDENTITY_OTP_TTL_SECONDS: '300',
    IDENTITY_SESSION_TTL_SECONDS: '86400',
    OTP_DELIVERY_MODE: 'telegram',
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    TELEGRAM_BOT_USERNAME: BOT_USERNAME,
    TELEGRAM_BOT_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TELEGRAM_API_BASE_URL: `http://127.0.0.1:${stubPort}`,
  });
});

afterAll(async () => {
  await cleanup();
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
  await pool.end();
});

beforeEach(async () => {
  stub.messages.length = 0;
  stub.users.clear();
  stub.getChatCalls.length = 0;
  // Real time: the buyer projection measures the 30-day freshness against the clock of the buyer read.
  now = new Date();
  await cleanup();
});

describe('S-TG-CONTACT link through the KAIDA bot', () => {
  it('issues a single-use pc_ link (digest only), retires the previous one and links the Start sender by stable id', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    const first = await createTelegramContactLink(OWNERS.a.id, { locale: 'kk', database: db, clock, bot });
    const token1 = tokenOf(first.botUrl);
    expect(first.botUrl).toBe(`https://t.me/${BOT_USERNAME}?start=${token1}`);
    expect(token1).toMatch(/^pc_[A-Za-z0-9_-]{43}$/);
    expect(token1.length).toBeLessThanOrEqual(64);
    expect(new Date(first.expiresAt).getTime() - now.getTime()).toBe(15 * 60_000);
    const stored = (await pool.query('SELECT token_digest FROM telegram_contact_link_tokens WHERE seller_id=$1', [a.sellerId])).rows;
    expect(stored).toHaveLength(1);
    expect(stored[0].token_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(token1);

    // A repeat press retires the earlier unused link.
    const second = await createTelegramContactLink(OWNERS.a.id, { locale: 'kk', database: db, clock, bot });
    await start(TG.one, token1, 'Shop_One');
    expect(stub.messages.at(-1)!.text).toBe('Сілтеменің мерзімі өтті. KAIDA.KZ сатушы кабинетінен жаңа сілтеме алыңыз.');
    expect((await pool.query('SELECT count(*)::int AS n FROM seller_telegram_contacts')).rows[0].n).toBe(0);

    await start(TG.one, tokenOf(second.botUrl), 'Shop_One');
    expect(stub.messages.at(-1)!.text).toBe('Telegram @shop_one KAIDA.KZ-ке қосылды. Кабинетке оралып, Telegram көрсетілетін нүктелерді таңдаңыз.');
    const contact = (await pool.query('SELECT telegram_user_id, telegram_username FROM seller_telegram_contacts WHERE seller_id=$1', [a.sellerId])).rows[0];
    expect(contact).toEqual({ telegram_user_id: String(TG.one), telegram_username: 'shop_one' });
    expect(await readTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toEqual({
      status: 'linked', username: 'shop_one', checkedAt: now.toISOString(), botAvailable: true,
    });

    // Single use: the same Start again changes nothing and gets the neutral reply.
    await start(TG.two, tokenOf(second.botUrl), 'someone_else');
    expect(stub.messages.at(-1)!.text).toBe('Сілтеменің мерзімі өтті. KAIDA.KZ сатушы кабинетінен жаңа сілтеме алыңыз.');
    expect((await pool.query('SELECT telegram_user_id FROM seller_telegram_contacts WHERE seller_id=$1', [a.sellerId])).rows[0].telegram_user_id).toBe(String(TG.one));
  });

  it('refuses expired, unknown and group-chat starts; a link without a username tells the Seller to set one', async () => {
    await makeSeller(OWNERS.a, 'Алатау');
    const link = await createTelegramContactLink(OWNERS.a.id, { locale: 'ru', database: db, clock, bot });
    await start(TG.one, tokenOf(link.botUrl), 'shop_one', 'group');
    expect(stub.messages).toHaveLength(0);
    await start(TG.one, 'pc_unknownunknownunknownunknownunknownunknown12');
    expect(stub.messages.at(-1)!.text).toBe('Ссылка устарела. Получите новую в кабинете продавца KAIDA.KZ.');
    advance(15 * 60_000 + 1);
    await start(TG.one, tokenOf(link.botUrl), 'shop_one');
    expect(stub.messages.at(-1)!.text).toBe('Ссылка устарела. Получите новую в кабинете продавца KAIDA.KZ.');
    expect((await pool.query('SELECT count(*)::int AS n FROM seller_telegram_contacts')).rows[0].n).toBe(0);

    const fresh = await createTelegramContactLink(OWNERS.a.id, { locale: 'ru', database: db, clock, bot });
    await start(TG.one, tokenOf(fresh.botUrl));
    expect(stub.messages.at(-1)!.text).toContain('у вашего аккаунта нет имени пользователя');
    expect(await readTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toMatchObject({ status: 'linked', username: null });
  });

  it('links only the Seller who issued the token; re-linking with another account replaces the stable id', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    const b = await makeSeller(OWNERS.b, 'Береке');
    const linkB = await createTelegramContactLink(OWNERS.b.id, { locale: 'ru', database: db, clock, bot });
    await start(TG.two, tokenOf(linkB.botUrl), 'bereke_shop');
    expect((await pool.query('SELECT seller_id FROM seller_telegram_contacts')).rows).toEqual([{ seller_id: b.sellerId }]);
    expect((await readTelegramContact(OWNERS.a.id, { database: db, clock, bot })).status).toBe('none');

    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    await replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, { ...details, telegramLinked: true }, { database: db, clock });
    await linkSeller(OWNERS.a.id, TG.two, 'shop_two');
    expect((await pool.query('SELECT telegram_user_id FROM seller_telegram_contacts WHERE seller_id=$1', [a.sellerId])).rows[0].telegram_user_id).toBe(String(TG.two));
    expect(await pointUsernames(a.sellerId)).toEqual(['shop_two', null]);
  });

  it('never touches the login link tables (P2 domain separation) and keeps the OTP path for other tokens', async () => {
    await makeSeller(OWNERS.a, 'Алатау');
    const count = async () => (await pool.query('SELECT (SELECT count(*) FROM telegram_otp_links) + (SELECT count(*) FROM telegram_otp_link_tokens) AS n')).rows[0].n;
    const before = await count();
    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    expect(await count()).toBe(before);
    // A non-pc_ token is still the login flow: its own neutral «код» reply, no contact change.
    await start(TG.one, 'abcdefghijklmnop123456', 'shop_one');
    expect(stub.messages.at(-1)!.text).toBe('Ссылка устарела или код уже использован. Запросите новый код на сайте KAIDA.KZ.');
    expect(await count()).toBe(before);
  });

  it('limits links to 5 per 10 minutes and needs a Seller and a configured bot', async () => {
    await makeUser(OWNERS.buyer);
    await expect(createTelegramContactLink(OWNERS.buyer.id, { locale: 'ru', database: db, clock, bot })).rejects.toMatchObject({ code: 'SELLER_REQUIRED', status: 403 });
    await makeSeller(OWNERS.a, 'Алатау');
    await expect(createTelegramContactLink(OWNERS.a.id, { locale: 'ru', database: db, clock, bot: null })).rejects.toMatchObject({ code: 'TELEGRAM_CONTACT_UNAVAILABLE', status: 503 });
    for (let i = 0; i < 5; i += 1) await createTelegramContactLink(OWNERS.a.id, { locale: 'ru', database: db, clock, bot });
    await expect(createTelegramContactLink(OWNERS.a.id, { locale: 'ru', database: db, clock, bot })).rejects.toMatchObject({ code: 'TELEGRAM_CONTACT_RATE_LIMITED', status: 429 });
    advance(10 * 60_000 + 1);
    await expect(createTelegramContactLink(OWNERS.a.id, { locale: 'ru', database: db, clock, bot })).resolves.toMatchObject({ botUrl: expect.stringContaining('?start=pc_') });
    expect(await readTelegramContact(OWNERS.a.id, { database: db, clock, bot: null })).toEqual({ status: 'none', username: null, checkedAt: null, botAvailable: false });
  });
});

describe('S-TG-CONTACT points and buyers (D-1 = A, D-2 = A)', () => {
  it('hides a typed username from buyers without deleting it; shows only the toggled, bot-linked point', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    await pool.query("UPDATE locations SET telegram_username='typed_shop' WHERE seller_id=$1", [a.sellerId]);
    expect(await storefrontTelegram(a.points[0]!)).toBeUndefined();
    expect(await offerTelegram(a.offerIds[0]!)).toBeUndefined();
    expect(await pointUsernames(a.sellerId)).toEqual(['typed_shop', 'typed_shop']);

    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    // Linking alone shows nothing: every point needs its own toggle.
    expect(await storefrontTelegram(a.points[0]!)).toBeUndefined();
    const view = await replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, { ...details, telegramLinked: true }, { database: db, clock });
    expect(view.contacts).toMatchObject({ telegram: 'shop_one', telegramLinked: true });
    expect(await storefrontTelegram(a.points[0]!)).toBe('shop_one');
    expect(await offerTelegram(a.offerIds[0]!)).toBe('shop_one');
    // The other point keeps its typed value hidden (P2-03.3: one point does not change another).
    expect(await storefrontTelegram(a.points[1]!)).toBeUndefined();
    expect(await pointUsernames(a.sellerId)).toEqual(['shop_one', 'typed_shop']);

    // An older client that omits Telegram keeps the toggle; off hides it on this point only.
    await replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, details, { database: db, clock });
    expect(await storefrontTelegram(a.points[0]!)).toBe('shop_one');
    await replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, { ...details, telegramLinked: false }, { database: db, clock });
    expect(await storefrontTelegram(a.points[0]!)).toBeUndefined();
    expect((await listOwnedPointDetails(OWNERS.a.id, { database: db }))[0]!.contacts).toMatchObject({ telegram: null, telegramLinked: false });
  });

  it('fans a refreshed username out to every toggled point; a vanished username hides the button until it returns', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    for (const point of a.points) await replaceOwnedPointDetails(OWNERS.a.id, point, { ...details, telegramLinked: true }, { database: db, clock });

    stub.users.set(TG.one, { username: 'Shop_Two', status: 'ok' });
    advance(2 * 60_000);
    expect(await refreshTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toMatchObject({ status: 'linked', username: 'shop_two', lastCheck: 'ok' });
    expect(stub.getChatCalls).toEqual([TG.one]);
    expect(await pointUsernames(a.sellerId)).toEqual(['shop_two', 'shop_two']);
    expect(await storefrontTelegram(a.points[1]!)).toBe('shop_two');

    stub.users.set(TG.one, { username: null, status: 'ok' });
    advance(2 * 60_000);
    expect(await refreshTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toMatchObject({ username: null, lastCheck: 'no_username' });
    expect(await pointUsernames(a.sellerId)).toEqual([null, null]);
    expect(await storefrontTelegram(a.points[0]!)).toBeUndefined();
    expect((await pool.query('SELECT count(*)::int AS n FROM locations WHERE seller_id=$1 AND telegram_verified_at IS NOT NULL', [a.sellerId])).rows[0].n).toBe(2);

    stub.users.set(TG.one, { username: 'shop_three', status: 'ok' });
    advance(2 * 60_000);
    await refreshTelegramContact(OWNERS.a.id, { database: db, clock, bot });
    expect(await storefrontTelegram(a.points[0]!)).toBe('shop_three');
  });

  it('400 chat not found clears the username everywhere; a Bot API failure is a 503 that changes nothing; 1 refresh a minute', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    await replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, { ...details, telegramLinked: true }, { database: db, clock });
    await expect(refreshTelegramContact(OWNERS.a.id, { database: db, clock, bot })).rejects.toMatchObject({ code: 'TELEGRAM_CONTACT_RATE_LIMITED', status: 429 });
    expect(stub.getChatCalls).toEqual([]);

    stub.users.set(TG.one, { username: 'other', status: 'error' });
    advance(61_000);
    await expect(refreshTelegramContact(OWNERS.a.id, { database: db, clock, bot })).rejects.toMatchObject({ code: 'TELEGRAM_CHECK_UNAVAILABLE', status: 503 });
    expect(await pointUsernames(a.sellerId)).toEqual(['shop_one', null]);
    expect(await storefrontTelegram(a.points[0]!)).toBe('shop_one');
    // The failed attempt counts for the 1-per-minute guard.
    await expect(refreshTelegramContact(OWNERS.a.id, { database: db, clock, bot })).rejects.toMatchObject({ status: 429 });

    stub.users.set(TG.one, { username: null, status: 'not_found' });
    advance(61_000);
    expect(await refreshTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toMatchObject({ status: 'linked', username: null, lastCheck: 'not_found' });
    expect(await pointUsernames(a.sellerId)).toEqual([null, null]);
    expect(await storefrontTelegram(a.points[0]!)).toBeUndefined();
  });

  it('D-3 = A: re-checks on cabinet open only after 24 h; 30 days without a successful check hide the buyer button', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    await replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, { ...details, telegramLinked: true }, { database: db, clock });
    stub.users.set(TG.one, { username: 'shop_two', status: 'ok' });

    advance(23 * HOUR);
    expect(await readTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toMatchObject({ username: 'shop_one' });
    expect(stub.getChatCalls).toEqual([]);
    advance(2 * HOUR);
    expect(await readTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toMatchObject({ username: 'shop_two', lastCheck: 'ok' });
    expect(stub.getChatCalls).toEqual([TG.one]);
    expect(await readTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toEqual({
      status: 'linked', username: 'shop_two', checkedAt: now.toISOString(), botAvailable: true,
    });
    expect(stub.getChatCalls).toEqual([TG.one]);

    // Staleness is measured from the last successful check (here: 31 days before the real buyer read).
    await pool.query("UPDATE seller_telegram_contacts SET username_checked_at = now() - interval '31 days' WHERE seller_id=$1", [a.sellerId]);
    expect(await storefrontTelegram(a.points[0]!)).toBeUndefined();
    expect(await offerTelegram(a.offerIds[0]!)).toBeUndefined();
    await pool.query("UPDATE seller_telegram_contacts SET username_checked_at = now() - interval '29 days' WHERE seller_id=$1", [a.sellerId]);
    expect(await storefrontTelegram(a.points[0]!)).toBe('shop_two');
  });

  it('any incoming message of the linked Seller refreshes the snapshot on every toggled point (no getChat)', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    const b = await makeSeller(OWNERS.b, 'Береке');
    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    await linkSeller(OWNERS.b.id, TG.one, 'shop_one');
    await replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, { ...details, telegramLinked: true }, { database: db, clock });
    await replaceOwnedPointDetails(OWNERS.b.id, b.points[1]!, { ...details, telegramLinked: true }, { database: db, clock });
    advance(HOUR);
    await handleTelegramWebhookUpdate({
      update_id: 5,
      message: { from: { id: TG.one, is_bot: false, username: 'Renamed_Shop' }, chat: { id: TG.one, type: 'private' }, text: 'привет' },
    }, { telegramConfig: bot, database: db, clock });
    expect(stub.getChatCalls).toEqual([]);
    expect(await pointUsernames(a.sellerId)).toEqual(['renamed_shop', null]);
    expect(await pointUsernames(b.sellerId)).toEqual([null, 'renamed_shop']);
    expect((await readTelegramContact(OWNERS.a.id, { database: db, clock, bot })).checkedAt).toBe(now.toISOString());
    // A group message or another user's message changes nothing.
    await handleTelegramWebhookUpdate({
      update_id: 6,
      message: { from: { id: TG.one, is_bot: false }, chat: { id: -1, type: 'group' }, text: 'hi' },
    }, { telegramConfig: bot, database: db, clock });
    expect(await pointUsernames(a.sellerId)).toEqual(['renamed_shop', null]);
  });

  it('disconnect removes the link and hides Telegram on every point of that Seller only', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    const b = await makeSeller(OWNERS.b, 'Береке');
    await linkSeller(OWNERS.a.id, TG.one, 'shop_one');
    await linkSeller(OWNERS.b.id, TG.two, 'bereke_shop');
    for (const point of a.points) await replaceOwnedPointDetails(OWNERS.a.id, point, { ...details, telegramLinked: true }, { database: db, clock });
    await replaceOwnedPointDetails(OWNERS.b.id, b.points[0]!, { ...details, telegramLinked: true }, { database: db, clock });
    expect(await disconnectTelegramContact(OWNERS.a.id, { database: db, clock, bot })).toEqual({ status: 'none', username: null, checkedAt: null, botAvailable: true });
    expect(await pointUsernames(a.sellerId)).toEqual([null, null]);
    expect((await pool.query('SELECT count(*)::int AS n FROM locations WHERE seller_id=$1 AND telegram_verified_at IS NOT NULL', [a.sellerId])).rows[0].n).toBe(0);
    expect(await storefrontTelegram(a.points[0]!)).toBeUndefined();
    expect(await storefrontTelegram(b.points[0]!)).toBe('bereke_shop');
    await expect(replaceOwnedPointDetails(OWNERS.a.id, a.points[0]!, { ...details, telegramLinked: true }, { database: db, clock }))
      .rejects.toMatchObject({ code: 'TELEGRAM_NOT_LINKED' });
  });
});

describe('S-TG-CONTACT HTTP API', () => {
  it('401/403/400/409 and never returns the Telegram id, chat id or token digest', async () => {
    const a = await makeSeller(OWNERS.a, 'Алатау');
    await makeUser(OWNERS.buyer);
    expect((await contactGet(request('/api/seller/telegram-contact', 'GET', null))).status).toBe(401);
    expect((await linkPost(request('/api/seller/telegram-contact/link', 'POST', null))).status).toBe(401);
    expect((await refreshPost(request('/api/seller/telegram-contact/refresh', 'POST', null))).status).toBe(401);
    expect((await contactDelete(request('/api/seller/telegram-contact', 'DELETE', null))).status).toBe(401);
    const notSeller = await contactGet(request('/api/seller/telegram-contact', 'GET', OWNERS.buyer.token));
    expect(notSeller.status).toBe(403);
    expect((await notSeller.json()).error.code).toBe('SELLER_REQUIRED');

    const none = await contactGet(request('/api/seller/telegram-contact', 'GET', OWNERS.a.token));
    expect(none.headers.get('cache-control')).toBe('no-store');
    expect(await none.json()).toEqual({ telegram: { status: 'none', username: null, checkedAt: null, botAvailable: true } });

    const notLinked = await detailsPut(request(`/api/seller/locations/${a.points[0]}/details`, 'PUT', OWNERS.a.token, { ...details, telegramLinked: true }), { params: Promise.resolve({ id: a.points[0]! }) });
    expect(notLinked.status).toBe(409);
    expect((await notLinked.json()).error.code).toBe('TELEGRAM_NOT_LINKED');
    const typed = await detailsPut(request(`/api/seller/locations/${a.points[0]}/details`, 'PUT', OWNERS.a.token, { ...details, telegram: '@typed_shop' }), { params: Promise.resolve({ id: a.points[0]! }) });
    expect(typed.status).toBe(400);
    expect((await typed.json()).error.code).toBe('TELEGRAM_BOT_REQUIRED');

    const linked = await linkPost(request('/api/seller/telegram-contact/link', 'POST', OWNERS.a.token));
    expect(linked.status).toBe(201);
    const { link } = await linked.json() as { link: { botUrl: string; expiresAt: string } };
    const token = tokenOf(link.botUrl);
    const webhook = await webhookPost(new NextRequest('http://127.0.0.1:3100/api/integrations/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: 9, message: { from: { id: TG.one, is_bot: false, username: 'shop_one' }, chat: { id: TG.one, type: 'private' }, text: `/start ${token}` } }),
    }));
    expect(webhook.status).toBe(200);
    // A wrong secret never reaches the contact handler.
    const forged = await webhookPost(new NextRequest('http://127.0.0.1:3100/api/integrations/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'x'.repeat(WEBHOOK_SECRET.length) },
      body: JSON.stringify({ update_id: 10, message: { from: { id: TG.two, is_bot: false, username: 'evil_shop' }, chat: { id: TG.two, type: 'private' }, text: 'hi' } }),
    }));
    expect(forged.status).toBe(401);

    const toggled = await detailsPut(request(`/api/seller/locations/${a.points[0]}/details`, 'PUT', OWNERS.a.token, { ...details, telegramLinked: true }), { params: Promise.resolve({ id: a.points[0]! }) });
    expect(toggled.status).toBe(200);
    const status = await contactGet(request('/api/seller/telegram-contact', 'GET', OWNERS.a.token));
    const statusBody = await status.json();
    expect(statusBody.telegram).toMatchObject({ status: 'linked', username: 'shop_one', botAvailable: true });
    const tooSoon = await refreshPost(request('/api/seller/telegram-contact/refresh', 'POST', OWNERS.a.token));
    expect(tooSoon.status).toBe(429);

    const digest = (await pool.query('SELECT token_digest FROM telegram_contact_link_tokens WHERE seller_id=$1', [a.sellerId])).rows[0].token_digest as string;
    const storefront = await getBuyerPointStorefront(a.points[0]!, { database: db, locale: 'ru', includeRating: false });
    const offer = await getBuyerOffer(a.offerIds[0]!, { database: db, locale: 'ru', includeRating: false });
    expect(storefront!.location.contacts?.telegramUsername).toBe('shop_one');
    const everything = JSON.stringify([link, statusBody, await toggled.json(), storefront, offer]);
    expect(everything).not.toContain(String(TG.one));
    expect(everything).not.toContain(digest);
    expect(everything).not.toContain('tg://');

    const removed = await contactDelete(request('/api/seller/telegram-contact', 'DELETE', OWNERS.a.token));
    expect(await removed.json()).toEqual({ telegram: { status: 'none', username: null, checkedAt: null, botAvailable: true } });
  });

  it('answers 503 for link and refresh when the bot is not configured (test mode)', async () => {
    await makeSeller(OWNERS.a, 'Алатау');
    process.env.OTP_DELIVERY_MODE = 'test';
    try {
      const link = await linkPost(request('/api/seller/telegram-contact/link', 'POST', OWNERS.a.token));
      expect(link.status).toBe(503);
      expect((await link.json()).error.code).toBe('TELEGRAM_CONTACT_UNAVAILABLE');
      expect((await refreshPost(request('/api/seller/telegram-contact/refresh', 'POST', OWNERS.a.token))).status).toBe(503);
      expect(await (await contactGet(request('/api/seller/telegram-contact', 'GET', OWNERS.a.token))).json())
        .toEqual({ telegram: { status: 'none', username: null, checkedAt: null, botAvailable: false } });
    } finally {
      process.env.OTP_DELIVERY_MODE = 'telegram';
    }
  });
});
