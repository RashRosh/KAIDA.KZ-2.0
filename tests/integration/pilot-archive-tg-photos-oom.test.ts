import { createServer, type Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectTestDatabase, testDatabaseUrl } from './database';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { createDiskPhotoStorage } from '../../src/modules/media/storage/photo-storage';
import { uploadPhoto } from '../../src/modules/media/application/upload-photo';
import { releaseUnattachedPhoto } from '../../src/modules/media/application/release-photo';
import { countUnattachedPhotos } from '../../src/modules/media/infrastructure/photos.repository';
import { PhotoRejectedError } from '../../src/modules/media/contracts/photo.contract';
import { deleteOfferDraft, saveOfferDraft } from '../../src/modules/offers/drafts/offer-drafts';
import { createCardChangeSet, updateCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema, cardUpdateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { PhotoNotFoundError } from '../../src/modules/seller-input/contracts/seller-change-set.contract';
import { scheduleBackgroundTelegramContactRefresh } from '../../src/modules/sellers/telegram-contact/telegram-contact.application';
import { deleteArchivedCard } from '../../src/modules/offers/application/delete-archived-card';
import {
  countFeedEvents,
  countFreeTitleCards,
  findSellerOfCard,
  listCardOffers,
  listFeedEvents,
  listFreeTitleEvents,
} from '../../src/modules/moderation/infrastructure/moderation.repository';
import {
  findCardCatalogLink,
  setCardProduct,
} from '../../src/modules/moderation/infrastructure/operator-catalog.repository';
import { loadReport, loadReportContext, readReportPhoto } from '../../src/modules/moderation/application/offer-reports';
import { submitVisitOutcome } from '../../src/modules/moderation/application/visit-outcomes';
import { listSellerComplaints } from '../../src/modules/seller-rating/application/seller-complaints';
import { createTelegramBotStubState, handleTelegramStubRequest } from '../support/telegram-bot-stub';
import { DELETE as sellerPhotoDeleteRoute } from '../../src/app/api/seller/photos/[id]/route';
import { GET as sellerMeGetRoute } from '../../src/app/api/seller/me/route';

let conn: Awaited<ReturnType<typeof connectTestDatabase>>;
let photoDir: string;
let sampleJpeg: Buffer;

const USERS = [
  'c9050000-0000-4000-8000-000000000001', // seller A
  'c9050000-0000-4000-8000-000000000002', // seller B
] as const;
const [sellerAUserId, sellerBUserId] = USERS;
const PHONES = ['+77000995101', '+77000995102'] as const;
const sellerAToken = randomUUID();
const sellerBToken = randomUUID();

let sellerALocationId: string;

const savedEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  PHOTO_STORAGE_DIR: process.env.PHOTO_STORAGE_DIR,
  PILOT_SELLER_ALLOWLIST_MODE: process.env.PILOT_SELLER_ALLOWLIST_MODE,
};

async function snapshotDir(dir: string): Promise<Record<string, string>> {
  const entries = (await readdir(dir, { recursive: true })).sort();
  const out: Record<string, string> = {};
  for (const rel of entries) {
    const full = join(dir, rel);
    try {
      const content = await readFile(full);
      out[rel] = createHash('sha256').update(content).digest('hex');
    } catch {
      // directory entry
    }
  }
  return out;
}

async function clean() {
  const p = conn.pool;
  const sellerQ = 'SELECT id FROM sellers WHERE owner_user_id = ANY($1::uuid[])';
  await p.query(`DELETE FROM offer_drafts WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM visit_outcomes WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM offer_reports WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id = i.change_set_id WHERE cs.seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellerQ}))`, [USERS]);
  await p.query(`DELETE FROM offers WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM seller_verified_phones WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM telegram_contact_link_tokens WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM seller_telegram_contacts WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query(`DELETE FROM locations WHERE seller_id IN (${sellerQ})`, [USERS]);
  await p.query('DELETE FROM sellers WHERE owner_user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM photos WHERE owner_user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [USERS]);
  await p.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [USERS]);
}

function makeDeletePhotoRequest(photoId: string, token: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/seller/photos/${photoId}`, {
    method: 'DELETE',
    headers: {
      origin: 'http://localhost:3000',
      host: 'localhost:3000',
      'sec-fetch-site': 'same-origin',
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
    },
  });
}

beforeAll(async () => {
  conn = await connectTestDatabase();
  photoDir = await mkdtemp(join(tmpdir(), 'kaida-ph5-photos-'));
  process.env.DATABASE_URL = testDatabaseUrl();
  process.env.PHOTO_STORAGE_DIR = photoDir;
  process.env.PILOT_SELLER_ALLOWLIST_MODE = 'off';
  sampleJpeg = await sharp({
    create: { width: 400, height: 320, channels: 3, background: { r: 120, g: 160, b: 200 } },
  }).jpeg({ quality: 80 }).toBuffer();
});

afterAll(async () => {
  await clean();
  await conn.pool.end();
  await rm(photoDir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(async () => {
  await clean();
  await conn.pool.query(
    'INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, now()), ($3, $4, now())',
    [sellerAUserId, PHONES[0], sellerBUserId, PHONES[1]],
  );
  await conn.pool.query(
    "INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1, $2, $3, now(), now() + interval '1 day'), ($4, $5, $6, now(), now() + interval '1 day')",
    [randomUUID(), sellerAUserId, digestSessionToken(sellerAToken), randomUUID(), sellerBUserId, digestSessionToken(sellerBToken)],
  );
  const setupA = await setupSeller(
    sellerAUserId,
    { seller: { displayName: 'Продавец PH5 A' }, location: { name: 'Точка A', type: 'shop', addressText: 'Алматы, Абая 10' } },
    { database: conn.db },
  );
  sellerALocationId = setupA.locations[0]!.id;
  await setupSeller(
    sellerBUserId,
    { seller: { displayName: 'Продавец PH5 B' }, location: { name: 'Точка B', type: 'shop', addressText: 'Алматы, Достык 20' } },
    { database: conn.db },
  );
});

function draftPayload(title: string, photoIds: string[]) {
  return {
    title,
    productId: null,
    price: '500',
    unit: { code: 'kg' as const },
    pack: null,
    sellerComment: '',
    photoIds,
    points: [{ locationId: sellerALocationId, ownPrice: null }],
  };
}

describe('PH5 §2.1 R2-safe 50-photo quota release and 24h upload cap', () => {
  it('releases unattached quota via DELETE /api/seller/photos/[id] without touching PHOTO_STORAGE_DIR and blocks re-attaching or foreign/attached release', async () => {
    const storage = createDiskPhotoStorage(photoDir);
    const first = await uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage });

    // Fill remaining 49 unattached slots directly in DB so we hit exactly 50 without waiting on 50 Sharp runs.
    for (let i = 0; i < 49; i++) {
      await conn.pool.query(
        'INSERT INTO photos (id, owner_user_id, width, height) VALUES ($1, $2, 400, 320)',
        [randomUUID(), sellerAUserId],
      );
    }
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(50);
    await expect(uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage }))
      .rejects.toMatchObject({ code: 'PHOTO_UNATTACHED_LIMIT' });

    const filesBefore = await snapshotDir(photoDir);

    // Cross-owner DELETE must not release Seller A's photo.
    const foreignRes = await sellerPhotoDeleteRoute(
      makeDeletePhotoRequest(first.id, sellerBToken),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(foreignRes.status).toBe(200);
    expect(await foreignRes.json()).toEqual({ released: false });
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(50);

    // Owner DELETE releases quota logically while preserving files on disk (R2 invariant).
    const ownRes = await sellerPhotoDeleteRoute(
      makeDeletePhotoRequest(first.id, sellerAToken),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(ownRes.status).toBe(200);
    expect(await ownRes.json()).toEqual({ released: true });
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(49);
    expect(await snapshotDir(photoDir)).toEqual(filesBefore);

    // Released photo can no longer be attached to a new card ChangeSet.
    await expect(createCardChangeSet(sellerAUserId, cardCreateBodySchema.parse({
      title: 'Яблоки',
      productId: null,
      price: '800',
      unit: { code: 'kg' },
      pack: null,
      sellerComment: '',
      photoIds: [first.id],
      points: [{ locationId: sellerALocationId }],
    }), { database: conn.db })).rejects.toBeInstanceOf(PhotoNotFoundError);

    // Uploading a 51st photo now succeeds.
    const second = await uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage });
    expect(second.id).toBeTruthy();
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(50);
  });

  it('excludes replaced photos from confirmed cards, releases draft photos on update/delete, auto-expires >24h orphans, and enforces 200/24h cap', async () => {
    const storage = createDiskPhotoStorage(photoDir);
    const pOld = await uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage });
    const pNew = await uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage });

    // Publish a card with pOld, verify attached photo cannot be released via DELETE.
    const created = await createCardChangeSet(sellerAUserId, cardCreateBodySchema.parse({
      title: 'Томаты',
      productId: null,
      price: '900',
      unit: { code: 'kg' },
      pack: null,
      sellerComment: '',
      photoIds: [pOld.id],
      points: [{ locationId: sellerALocationId }],
    }), { database: conn.db });
    const confirmed = await confirmSellerChangeSet(sellerAUserId, created.id, { database: conn.db });
    const offer = confirmed.items[0]!.resultOffer!;
    const cardRow = (await conn.pool.query<{ card_id: string; revision: number }>('SELECT card_id, revision FROM offers WHERE id = $1', [offer.id])).rows[0]!;
    const cardId = cardRow.card_id;

    expect(await releaseUnattachedPhoto(sellerAUserId, pOld.id, { database: conn.db })).toBe(false);

    // Replace pOld with pNew on the published card: pOld loses offer_photos row, but must NOT re-enter unattached quota.
    const updated = await updateCardChangeSet(sellerAUserId, cardId, cardUpdateBodySchema.parse({
      title: 'Томаты',
      productId: null,
      price: '950',
      unit: { code: 'kg' },
      pack: null,
      sellerComment: '',
      photoIds: [pNew.id],
      offers: [{ offerId: offer.id, revision: cardRow.revision, applyPrice: true }],
      addPoints: [],
    }), { database: conn.db });
    await confirmSellerChangeSet(sellerAUserId, updated.id, { database: conn.db });
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(0);

    // Draft photo release on update & delete.
    const dPhoto1 = await uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage });
    const dPhoto2 = await uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage });
    const draft = await saveOfferDraft(sellerAUserId, null, draftPayload('Черновик', [dPhoto1.id, dPhoto2.id]), { database: conn.db });
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(2);

    // Removing dPhoto1 from draft releases dPhoto1.
    await saveOfferDraft(sellerAUserId, draft.id, draftPayload('Черновик', [dPhoto2.id]), { database: conn.db });
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(1);

    // Deleting draft releases dPhoto2.
    await deleteOfferDraft(sellerAUserId, draft.id, { database: conn.db });
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(0);

    // >24h orphan auto-excluded from 50-quota; >24h photo kept in a draft remains counted & attachable.
    const oldOrphanId = randomUUID();
    const oldDraftPhotoId = randomUUID();
    await conn.pool.query(
      "INSERT INTO photos (id, owner_user_id, width, height, created_at) VALUES ($1, $3, 400, 320, now() - interval '26 hours'), ($2, $3, 400, 320, now() - interval '26 hours')",
      [oldOrphanId, oldDraftPhotoId, sellerAUserId],
    );
    await saveOfferDraft(sellerAUserId, null, draftPayload('Старый черновик', [oldDraftPhotoId]), { database: conn.db });
    expect(await countUnattachedPhotos(conn.db, sellerAUserId)).toBe(1);

    // Rolling 24h cap (200): even if every photo is released, a 201st upload in 24h is rejected.
    const existingRecent = Number((await conn.pool.query(
      "SELECT count(*)::int AS n FROM photos WHERE owner_user_id = $1 AND created_at >= now() - interval '24 hours'",
      [sellerAUserId],
    )).rows[0]!.n);
    for (let i = existingRecent; i < 200; i++) {
      await conn.pool.query(
        'INSERT INTO photos (id, owner_user_id, width, height, released_at) VALUES ($1, $2, 400, 320, now())',
        [randomUUID(), sellerAUserId],
      );
    }
    await expect(uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage }))
      .rejects.toThrow(PhotoRejectedError);
  });
});

describe('PH5 §2.3 S-TG-CONTACT background refresh on GET /api/seller/me', () => {
  const BOT_TOKEN = '123456789:AAH_ph5_bg_refresh_stub_token_0000';
  const BOT_USERNAME = 'kaida_ph5_test_bot';
  const WEBHOOK_SECRET = 'ph5_telegram_webhook_secret_0123456789';
  const TG_USER_ID = 7_700_550_001;
  let stubServer: Server;
  let stubBaseUrl: string;
  let stub: ReturnType<typeof createTelegramBotStubState>;
  let savedTgEnv: Record<string, string | undefined>;

  beforeAll(async () => {
    savedTgEnv = {
      OTP_DELIVERY_MODE: process.env.OTP_DELIVERY_MODE,
      TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
      TELEGRAM_BOT_USERNAME: process.env.TELEGRAM_BOT_USERNAME,
      TELEGRAM_BOT_WEBHOOK_SECRET: process.env.TELEGRAM_BOT_WEBHOOK_SECRET,
      TELEGRAM_API_BASE_URL: process.env.TELEGRAM_API_BASE_URL,
    };
    stub = createTelegramBotStubState(BOT_TOKEN);
    stubServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const webReq = new Request(`http://127.0.0.1${req.url ?? '/'}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        ...(body && req.method !== 'GET' && req.method !== 'HEAD' ? { body } : {}),
      });
      const webRes = await handleTelegramStubRequest(webReq, stub);
      res.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(Buffer.from(await webRes.arrayBuffer()));
    });
    await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', resolve));
    const addr = stubServer.address();
    if (!addr || typeof addr === 'string') throw new Error('stub failed to bind');
    stubBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => stubServer.close(() => resolve()));
    for (const [k, v] of Object.entries(savedTgEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  beforeEach(() => {
    stub.messages.length = 0;
    stub.blockedChatIds.clear();
    stub.users.clear();
    stub.getChatCalls.length = 0;
    process.env.OTP_DELIVERY_MODE = 'test';
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_BOT_USERNAME;
    delete process.env.TELEGRAM_BOT_WEBHOOK_SECRET;
    delete process.env.TELEGRAM_API_BASE_URL;
  });

  it('deduplicates concurrent background refreshes, fans out updated username, ignores network failures, and makes 0 calls when bot mode is off', async () => {
    const sellerRow = (await conn.pool.query<{ id: string }>('SELECT id FROM sellers WHERE owner_user_id = $1', [sellerAUserId])).rows[0]!;
    const sellerId = sellerRow.id;
    const staleAt = new Date(Date.now() - 25 * 60 * 60_000);
    await conn.pool.query(
      'INSERT INTO seller_telegram_contacts (seller_id, telegram_user_id, telegram_username, linked_at, username_checked_at, updated_at) VALUES ($1, $2, $3, $4, $4, $4)',
      [sellerId, TG_USER_ID, 'old_seller_handle', staleAt],
    );
    await conn.pool.query(
      'UPDATE locations SET telegram_username = $1, telegram_verified_at = $2 WHERE id = $3',
      ['old_seller_handle', staleAt, sellerALocationId],
    );

    // When bot mode is off (bot = null), 0 network calls and no DB updates happen.
    await scheduleBackgroundTelegramContactRefresh(sellerId, { database: conn.db, bot: null });
    expect(stub.getChatCalls).toHaveLength(0);

    // Configure loopback bot stub with a new username; fire two concurrent refreshes → exactly 1 getChat!
    stub.users.set(TG_USER_ID, { username: 'new_seller_handle', status: 'ok' });
    const bot = { botToken: BOT_TOKEN, botUsername: BOT_USERNAME, apiBaseUrl: new URL(stubBaseUrl) };
    await Promise.all([
      scheduleBackgroundTelegramContactRefresh(sellerId, { database: conn.db, bot }),
      scheduleBackgroundTelegramContactRefresh(sellerId, { database: conn.db, bot }),
    ]);
    expect(stub.getChatCalls).toHaveLength(1);

    const updatedLoc = (await conn.pool.query<{ telegram_username: string | null }>(
      'SELECT telegram_username FROM locations WHERE id = $1',
      [sellerALocationId],
    )).rows[0]!;
    expect(updatedLoc.telegram_username).toBe('new_seller_handle');

    // Simulate 500 from Telegram Bot API on a newly stale contact: must not throw and must keep existing username.
    await conn.pool.query(
      "UPDATE seller_telegram_contacts SET username_checked_at = now() - interval '26 hours', updated_at = now() - interval '26 hours' WHERE seller_id = $1",
      [sellerId],
    );
    stub.users.set(TG_USER_ID, { username: null, status: 'error' });
    await expect(scheduleBackgroundTelegramContactRefresh(sellerId, { database: conn.db, bot })).resolves.toBeUndefined();
    const stillKept = (await conn.pool.query<{ telegram_username: string | null }>(
      'SELECT telegram_username FROM locations WHERE id = $1',
      [sellerALocationId],
    )).rows[0]!;
    expect(stillKept.telegram_username).toBe('new_seller_handle');

    // End-to-end via GET /api/seller/me with OTP_DELIVERY_MODE=telegram.
    await conn.pool.query(
      "UPDATE seller_telegram_contacts SET username_checked_at = now() - interval '26 hours', updated_at = now() - interval '26 hours' WHERE seller_id = $1",
      [sellerId],
    );
    stub.users.set(TG_USER_ID, { username: 'me_refreshed_handle', status: 'ok' });
    process.env.OTP_DELIVERY_MODE = 'telegram';
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    process.env.TELEGRAM_BOT_USERNAME = BOT_USERNAME;
    process.env.TELEGRAM_BOT_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.TELEGRAM_API_BASE_URL = stubBaseUrl;

    const meRes = await sellerMeGetRoute(new NextRequest('http://localhost:3000/api/seller/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sellerAToken}` },
    }));
    expect(meRes.status).toBe(200);

    // Wait briefly for fire-and-forget fallback outside Next.js request scope to finish updating DB.
    let finalUsername: string | null = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      const r = (await conn.pool.query<{ telegram_username: string | null }>(
        'SELECT telegram_username FROM locations WHERE id = $1',
        [sellerALocationId],
      )).rows[0]!;
      if (r.telegram_username === 'me_refreshed_handle') {
        finalUsername = r.telegram_username;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(finalUsername).toBe('me_refreshed_handle');
  });
});

describe('PH5 §2.4 offers.deleted_at IS NULL in 5 operator and complaint queries', () => {
  it('excludes soft-deleted archived cards from operator feed/catalog/card queries, blocks new reports, keeps historical loadReport(current:null)+photo, and clears cardId in seller complaints', async () => {
    const storage = createDiskPhotoStorage(photoDir);
    const photo = await uploadPhoto(sellerAUserId, sampleJpeg, { database: conn.db, storage });
    const created = await createCardChangeSet(sellerAUserId, cardCreateBodySchema.parse({
      title: 'Редкий мандарин PH5',
      productId: null,
      price: '1200',
      unit: { code: 'kg' },
      pack: null,
      sellerComment: '',
      photoIds: [photo.id],
      points: [{ locationId: sellerALocationId }],
    }), { database: conn.db });
    const confirmed = await confirmSellerChangeSet(sellerAUserId, created.id, { database: conn.db });
    const offerId = confirmed.items[0]!.resultOffer!.id;
    const offerRow = (await conn.pool.query<{ card_id: string; seller_id: string; revision: number }>(
      'SELECT card_id, seller_id, revision FROM offers WHERE id = $1',
      [offerId],
    )).rows[0]!;
    const { card_id: cardId, seller_id: sellerId, revision } = offerRow;

    // Submit a verified buyer problem outcome before archival deletion.
    const ctxBefore = await loadReportContext(offerId, 'ru', { database: conn.db });
    const outcome = await submitVisitOutcome(
      { kind: 'user', userId: sellerBUserId },
      offerId,
      {
        outcome: 'problem',
        reason: 'out_of_stock',
        text: 'Товара не было на витрине',
        photoId: null,
        version: ctxBefore.evidence.version,
        locale: 'ru',
        submissionId: randomUUID(),
        hasVisitSignal: false,
      },
      { database: conn.db },
    );
    const reportId = outcome.reportId!;

    // Verify all 5 seams see the live card before deletion.
    expect((await listFreeTitleEvents(conn.db, { limit: 100, offset: 0 })).some((e) => e.card_id === cardId)).toBe(true);
    expect((await listFeedEvents(conn.db, { since: null, limit: 100, offset: 0 })).some((e) => e.card_id === cardId)).toBe(true);
    expect(await listCardOffers(conn.db, [cardId])).toHaveLength(1);
    expect(await findSellerOfCard(conn.db, cardId)).toBe(sellerId);
    expect(await findCardCatalogLink(conn.db, cardId)).toEqual({ productId: null });
    const complaintsBefore = await listSellerComplaints(sellerId, { database: conn.db });
    expect(complaintsBefore.complaints.find((c) => c.id === reportId)?.cardId).toBe(cardId);

    const freeCountBefore = await countFreeTitleCards(conn.db);
    const feedCountBefore = await countFeedEvents(conn.db, null);

    // Age offer into archive (> 336 h) and soft-delete via deleteArchivedCard.
    await conn.pool.query("UPDATE offers SET last_confirmed_at = now() - interval '400 hours' WHERE id = $1", [offerId]);
    await deleteArchivedCard(sellerAUserId, cardId, { expectedRevisions: { [offerId]: revision } }, { database: conn.db });

    // (1) freeTitleCards & feedEvents exclude the soft-deleted card.
    expect((await listFreeTitleEvents(conn.db, { limit: 100, offset: 0 })).some((e) => e.card_id === cardId)).toBe(false);
    expect(await countFreeTitleCards(conn.db)).toBe(freeCountBefore - 1);
    expect((await listFeedEvents(conn.db, { since: null, limit: 100, offset: 0 })).some((e) => e.card_id === cardId)).toBe(false);
    expect(await countFeedEvents(conn.db, null)).toBe(feedCountBefore - 1);

    // (2) listCardOffers & findSellerOfCard ignore soft-deleted rows.
    expect(await listCardOffers(conn.db, [cardId])).toEqual([]);
    expect(await findSellerOfCard(conn.db, cardId)).toBeNull();

    // (3) findCardCatalogLink & setCardProduct ignore soft-deleted rows.
    expect(await findCardCatalogLink(conn.db, cardId)).toBeUndefined();
    const someProduct = (await conn.pool.query<{ id: string }>('SELECT id FROM products LIMIT 1')).rows[0];
    if (someProduct) {
      expect(await setCardProduct(conn.db, cardId, someProduct.id)).toBe(0);
    }

    // (4) New report context fails with 404 NOT_FOUND, while historical loadReport returns current: null + evidence photo.
    await expect(loadReportContext(offerId, 'ru', { database: conn.db })).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    const historical = await loadReport(reportId, { database: conn.db });
    expect(historical.id).toBe(reportId);
    expect(historical.current).toBeNull();
    expect(await readReportPhoto(reportId, photo.id, 'display', { database: conn.db, storage })).not.toBeNull();

    // (5) listSellerComplaints keeps the complaint for rating accuracy, with cardId: null (no broken editor link).
    const complaintsAfter = await listSellerComplaints(sellerId, { database: conn.db });
    const afterItem = complaintsAfter.complaints.find((c) => c.id === reportId);
    expect(afterItem).toBeDefined();
    expect(afterItem?.cardId).toBeNull();
  });
});
