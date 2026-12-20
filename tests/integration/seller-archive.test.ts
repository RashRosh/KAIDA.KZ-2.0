import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import { findNearbyOffers } from '../../src/modules/discovery/application/find-nearby-offers';
import { getInterestFeed } from '../../src/modules/discovery/application/get-interest-feed';
import { listFavourites, putFavourite } from '../../src/modules/favourites/application/manage-favourites';
import { putBuyerInterest } from '../../src/modules/interests/application/manage-interests';
import { createOwnedLocation } from '../../src/modules/locations/application/create-owned-location';
import { syncPublicPhotos } from '../../src/modules/media/application/sync-public-photos';
import { uploadPhoto } from '../../src/modules/media/application/upload-photo';
import { createDiskPhotoStorage } from '../../src/modules/media/storage/photo-storage';
import { loadReport, loadReportContext, readReportPhoto, submitReport } from '../../src/modules/moderation/application/offer-reports';
import { removeCard } from '../../src/modules/moderation/application/operator-post-check';
import { CardRemovedByOperatorError } from '../../src/modules/moderation/contracts/moderation.contract';
import { submitReportSchema } from '../../src/modules/moderation/contracts/report.contract';
import {
  CardNotArchivedError,
  deleteArchivedCard,
  findExpiredArchivedCards,
  purgeArchivedCard,
  purgeExpiredArchivedCards,
} from '../../src/modules/offers/application/delete-archived-card';
import { listOwnedOffers } from '../../src/modules/offers/application/list-owned-offers';
import { getBuyerOffer } from '../../src/modules/search/application/get-buyer-offer';
import { getBuyerPointStorefront } from '../../src/modules/search/application/get-buyer-point-storefront';
import { searchOffers } from '../../src/modules/search/application/search-offers';
import { createCardChangeSet, pointPriceChangeSet, updateCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { createOfferManagementChangeSet } from '../../src/modules/seller-input/application/create-offer-management-change-set';
import { reconfirmCards } from '../../src/modules/seller-input/application/reconfirm-actuality';
import { CardNotFoundError, cardCreateBodySchema, cardUpdateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { OfferAlreadyInactiveError, OfferChangedError, OfferNotFoundError, SellerRequiredError, sellerOfferChangeBodySchema } from '../../src/modules/seller-input/contracts/seller-change-set.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase } from './database';

// seller-archive §12 acceptance at the application seam on PostgreSQL 18: the archive date and expiry, «Удалить» (only the
// archived switched-on points, idempotent, refused for removed / not archived / changed cards), deleted Offers gone from
// every Seller and buyer read and from every ChangeSet path, reports and the operator's photos kept, PHOTO_STORAGE_DIR
// untouched while the public copy disappears, and the 30-day expiry job (dry run, live, re-checked under the lock).

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
let workspace: string;
let source: string;
let target: string;

const H = 60 * 60 * 1000;
const NOW = new Date('2026-12-20T12:00:00.000Z');
const clock = () => NOW;
const ago = (hours: number) => new Date(NOW.getTime() - hours * H);
const SELLER = { id: 'a4300000-0000-4000-8000-000000000001', phone: '+77010043001' };
const OTHER = { id: 'a4300000-0000-4000-8000-000000000002', phone: '+77010043002' };
const OPERATOR = { id: 'a4300000-0000-4000-8000-000000000003', phone: '+77010043003' };
const BUYER = { id: 'a4300000-0000-4000-8000-000000000004', phone: '+77010043004' };
const PRODUCT = 'a4300000-0000-4000-8000-000000000005';
const users = [SELLER, OTHER, OPERATOR, BUYER];
const settings = { archiveHours: 336, archiveRetentionHours: 720 };
const deps = { database: undefined as unknown as Database, clock, ...settings };
// Buyer reads with a long validity period: an archived card would still be visible, so only the deletion can hide it.
const buyerRead = () => ({ database: db, clock, validityPeriodHours: 5000 });
const buyerLocation = { latitude: 43.25, longitude: 76.95 };
let points: string[] = [];

async function cleanup() {
  const owners = [SELLER.id, OTHER.id];
  const sellers = `SELECT id FROM sellers WHERE owner_user_id = ANY('{${owners.join(',')}}'::uuid[])`;
  await pool.query('DELETE FROM buyer_offer_favourites WHERE user_id=$1', [BUYER.id]);
  await pool.query('DELETE FROM buyer_interests WHERE user_id=$1', [BUYER.id]);
  await pool.query(`DELETE FROM offer_reports WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM offer_card_removals WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets s ON s.id=i.change_set_id WHERE s.seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM actuality_reminders_sent WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${sellers})`);
  await pool.query('DELETE FROM photos WHERE owner_user_id = ANY($1::uuid[])', [owners]);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${sellers})`);
  await pool.query('DELETE FROM sellers WHERE owner_user_id = ANY($1::uuid[])', [owners]);
  await pool.query('DELETE FROM products WHERE id=$1', [PRODUCT]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [users.map((u) => u.id), users.map((u) => u.phone)]);
}

async function snapshot(directory: string) {
  const files: Record<string, string> = {};
  const walk = async (current: string) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files[relative(directory, full)] = createHash('sha256').update(await readFile(full)).digest('hex');
    }
  };
  await walk(directory);
  return files;
}

async function exists(file: string) {
  return readFile(file).then(() => true, () => false);
}

const publicFile = (photoId: string) => join(target, photoId.slice(0, 2), `${photoId}.display.webp`);
const storage = () => createDiskPhotoStorage(source);

async function upload(red: number) {
  const bytes = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: red, g: 90, b: 40 } } }).jpeg().toBuffer();
  return (await uploadPhoto(SELLER.id, bytes, { database: db, storage: storage() })).id;
}

const base = { unit: { code: 'kg' }, pack: null, sellerComment: null };

// Publishes a card in the given points; then every point is moved back by its own number of hours.
async function card(title: string, at: string[], hoursAgo: number[], extra: { photoIds?: string[]; productId?: string | null } = {}) {
  const proposal = await createCardChangeSet(SELLER.id, cardCreateBodySchema.parse({
    ...base, productId: extra.productId ?? null, photoIds: extra.photoIds ?? [], title, price: '1500',
    points: at.map((locationId) => ({ locationId })),
  }), { database: db });
  await confirmSellerChangeSet(SELLER.id, proposal.id, { database: db, clock });
  const offers = (await listOwnedOffers(SELLER.id, { database: db, clock })).filter((offer) => offer.product.name === title);
  for (const [index, locationId] of at.entries()) {
    await pool.query('UPDATE offers SET last_confirmed_at=$1 WHERE card_id=$2 AND location_id=$3', [ago(hoursAgo[index]!), offers[0]!.cardId, locationId]);
  }
  return { cardId: offers[0]!.cardId, offerIds: at.map((locationId) => offers.find((offer) => offer.location.id === locationId)!.id) };
}

async function switchOff(offerId: string) {
  const proposal = await createOfferManagementChangeSet(SELLER.id, offerId, sellerOfferChangeBodySchema.parse({ action: 'deactivate_offer' }), { database: db });
  await confirmSellerChangeSet(SELLER.id, proposal.id, { database: db, clock });
}

async function sellerOffers(cardId: string) {
  return (await listOwnedOffers(SELLER.id, { database: db, clock, ...{ archiveRetentionHours: 720 } })).filter((offer) => offer.cardId === cardId);
}

async function revisions(cardId: string) {
  const offers = (await sellerOffers(cardId)).filter((offer) => offer.status === 'active');
  return Object.fromEntries(offers.map((offer) => [offer.id, offer.revision]));
}

async function row(offerId: string) {
  return (await pool.query('SELECT status, deleted_at, deleted_reason FROM offers WHERE id=$1', [offerId])).rows[0] as { status: string; deleted_at: Date | null; deleted_reason: string | null };
}

beforeAll(async () => {
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
  deps.database = db;
  workspace = await mkdtemp(join(tmpdir(), 'kaida-seller-archive-'));
  source = join(workspace, 'photos');
  target = join(workspace, 'public-photos');
});

beforeEach(async () => {
  await cleanup();
  await pool.query('INSERT INTO users (id, phone_e164, created_at) SELECT * FROM unnest($1::uuid[], $2::text[], $3::timestamptz[])',
    [users.map((u) => u.id), users.map((u) => u.phone), users.map(() => ago(5000))]);
  const seller = await setupSeller(SELLER.id, {
    seller: { displayName: 'Archive seller' },
    location: { name: 'Архив А', type: 'shop', addressText: 'Almaty A' },
  }, { database: db });
  const b = await createOwnedLocation(SELLER.id, { name: 'Архив Б', type: 'shop', addressText: 'Almaty B' }, { database: db });
  points = [seller.locations[0]!.id, b.id];
  await pool.query('UPDATE locations SET latitude=43.25, longitude=76.95 WHERE id = ANY($1::uuid[])', [points]);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  await rm(workspace, { recursive: true, force: true });
});

describe('archive date and expiry (§4.2)', () => {
  it('derives archivedAt from the latest switched-on confirmation and expiresAt = +720 h; follows changed settings', async () => {
    const twoPoints = await card('Архив груши', points, [500, 400]);
    const fresh = await card('Архив хлеб', [points[0]!], [10]);
    const [lead] = await sellerOffers(twoPoints.cardId);
    expect(lead!.archive).toEqual({ archivedAt: ago(400 - 336).toISOString(), expiresAt: ago(400 - 336 - 720).toISOString() });
    expect((await sellerOffers(twoPoints.cardId)).every((offer) => offer.archive?.archivedAt === lead!.archive!.archivedAt)).toBe(true);
    expect((await sellerOffers(fresh.cardId))[0]!.archive).toBeNull();
    const changed = (await listOwnedOffers(SELLER.id, {
      database: db, clock, archiveRetentionHours: 48,
      actualityPolicy: { dueHours: 24, ageingHours: 48, hiddenHours: 168, archiveHours: 200 },
    })).find((offer) => offer.cardId === twoPoints.cardId)!;
    expect(changed.archive).toEqual({ archivedAt: ago(200).toISOString(), expiresAt: ago(152).toISOString() });
  });

  it('never puts a switched-off or operator-removed card in the archive (D-2 = A)', async () => {
    const off = await card('Архив сыр', [points[0]!], [900]);
    await pool.query('UPDATE offers SET status=$1 WHERE id=$2', ['inactive', off.offerIds[0]]);
    const removed = await card('Архив мёд', [points[0]!], [900]);
    await removeCard(OPERATOR.id, removed.cardId, { reason: 'other', comment: null }, { database: db });
    expect((await sellerOffers(off.cardId))[0]!.archive).toBeNull();
    expect((await sellerOffers(removed.cardId))[0]!.archive).toBeNull();
    await expect(deleteArchivedCard(SELLER.id, off.cardId, { expectedRevisions: { [off.offerIds[0]!]: 1 } }, deps)).rejects.toBeInstanceOf(CardNotArchivedError);
    await expect(deleteArchivedCard(SELLER.id, removed.cardId, { expectedRevisions: await revisions(removed.cardId) }, deps)).rejects.toBeInstanceOf(CardRemovedByOperatorError);
    await expect(reconfirmCards(SELLER.id, [removed.cardId], { database: db, clock })).rejects.toBeInstanceOf(CardRemovedByOperatorError);
  });
});

describe('«Удалить» (§4.5)', () => {
  it('deletes exactly the archived switched-on points, keeps the switched-off one, and a repeat gives the same outcome', async () => {
    const pears = await card('Архив яблоки', points, [600, 600]);
    await switchOff(pears.offerIds[1]!);
    const expected = await revisions(pears.cardId);
    expect(Object.keys(expected)).toEqual([pears.offerIds[0]]);

    const outcome = await deleteArchivedCard(SELLER.id, pears.cardId, { expectedRevisions: expected }, deps);
    expect(outcome).toEqual({ deletedOfferIds: [pears.offerIds[0]], keptOfferIds: [pears.offerIds[1]] });
    expect(await row(pears.offerIds[0]!)).toMatchObject({ status: 'inactive', deleted_reason: 'seller', deleted_at: NOW });
    expect(await row(pears.offerIds[1]!)).toMatchObject({ status: 'inactive', deleted_reason: null, deleted_at: null });

    // Repeat after a lost response: 200 with the same outcome, nothing changes.
    expect(await deleteArchivedCard(SELLER.id, pears.cardId, { expectedRevisions: expected }, { ...deps, clock: () => new Date(NOW.getTime() + 60_000) })).toEqual(outcome);
    expect(await row(pears.offerIds[0]!)).toMatchObject({ deleted_at: NOW });

    // The Seller sees only the kept switched-off point.
    const left = await sellerOffers(pears.cardId);
    expect(left.map((offer) => [offer.id, offer.status])).toEqual([[pears.offerIds[1], 'inactive']]);
  });

  it('refuses a live card, a stale revision, another Seller and a missing Seller', async () => {
    const live = await card('Архив молоко', points, [600, 20]);
    await expect(deleteArchivedCard(SELLER.id, live.cardId, { expectedRevisions: await revisions(live.cardId) }, deps)).rejects.toBeInstanceOf(CardNotArchivedError);

    const old = await card('Архив кефир', [points[0]!], [700]);
    await expect(deleteArchivedCard(SELLER.id, old.cardId, { expectedRevisions: { [old.offerIds[0]!]: 99 } }, deps)).rejects.toBeInstanceOf(OfferChangedError);
    await expect(deleteArchivedCard(SELLER.id, old.cardId, { expectedRevisions: {} }, deps)).rejects.toBeInstanceOf(OfferChangedError);

    await expect(deleteArchivedCard(OPERATOR.id, old.cardId, { expectedRevisions: await revisions(old.cardId) }, deps)).rejects.toBeInstanceOf(SellerRequiredError);
    await setupSeller(OTHER.id, { seller: { displayName: 'Other' }, location: { name: 'Чужая', type: 'shop', addressText: 'Almaty C' } }, { database: db });
    await expect(deleteArchivedCard(OTHER.id, old.cardId, { expectedRevisions: await revisions(old.cardId) }, deps)).rejects.toBeInstanceOf(OfferNotFoundError);
    expect(await row(old.offerIds[0]!)).toMatchObject({ status: 'active', deleted_at: null });
  });

  it('removes the card from every buyer read and keeps reports, the operator photo and PHOTO_STORAGE_DIR', async () => {
    await pool.query("INSERT INTO products (id, name) VALUES ($1, 'Архивный товар')", [PRODUCT]);
    const photo = await upload(30);
    const kiwi = await card('Архив киви', [points[0]!], [0], { photoIds: [photo], productId: PRODUCT });
    const offerId = kiwi.offerIds[0]!;
    // While fresh: the buyer saves it, follows the product and reports it.
    await putFavourite(BUYER.id, offerId, points[0]!, { database: db, clock });
    await putBuyerInterest(BUYER.id, PRODUCT, { database: db });
    const context = await loadReportContext(offerId, 'ru', { database: db, clock });
    const { receipt } = await submitReport(BUYER.id, submitReportSchema.parse({
      submissionId: randomUUID(), offerId, version: context.evidence.version, locale: 'ru', reason: 'price_mismatch', text: 'Цена другая',
    }), { database: db, clock });
    // Then it ages into the archive.
    await pool.query('UPDATE offers SET last_confirmed_at=$1 WHERE id=$2', [ago(700), offerId]);

    const visible = async () => ({
      search: (await searchOffers('Архив киви', db, buyerRead())).offers.some((offer) => offer.id === offerId),
      nearby: (await findNearbyOffers(buyerLocation, db, { ...buyerRead(), nearbyRadiusMeters: 20_000 })).offers.some((offer) => offer.id === offerId),
      detail: (await getBuyerOffer(offerId, buyerRead())) !== null,
      storefront: ((await getBuyerPointStorefront(points[0]!, buyerRead()))?.offers ?? []).some((offer) => offer.id === offerId),
      forYou: (await getInterestFeed(BUYER.id, db, { clock, validityPeriodHours: 5000 })).offers.some((offer) => offer.id === offerId),
    });
    expect(await visible()).toEqual({ search: true, nearby: true, detail: true, storefront: true, forYou: true });
    await syncPublicPhotos({ database: db, sourceDirectory: source, publicDirectory: target });
    expect(await exists(publicFile(photo))).toBe(true);
    const originals = await snapshot(source);
    const favouriteBefore = (await listFavourites(BUYER.id, { database: db, clock })).find((item) => item.offerId === offerId)!;
    expect(favouriteBefore).toMatchObject({ state: 'unavailable', coverPhotoId: photo });

    await deleteArchivedCard(SELLER.id, kiwi.cardId, { expectedRevisions: await revisions(kiwi.cardId) }, deps);

    expect(await visible()).toEqual({ search: false, nearby: false, detail: false, storefront: false, forYou: false });
    expect(await sellerOffers(kiwi.cardId)).toEqual([]);
    // Favourites: an identifiable unavailable row without a photo, which the buyer can remove.
    const favourite = (await listFavourites(BUYER.id, { database: db, clock })).find((item) => item.offerId === offerId)!;
    expect(favourite).toMatchObject({ state: 'unavailable', title: expect.any(String) });
    expect(favourite).not.toHaveProperty('coverPhotoId');
    // The public copy disappears; the original files, the photo rows and the report with its photo stay.
    await syncPublicPhotos({ database: db, sourceDirectory: source, publicDirectory: target });
    expect(await exists(publicFile(photo))).toBe(false);
    expect(await snapshot(source)).toEqual(originals);
    expect((await pool.query('SELECT count(*)::int AS n FROM photos WHERE id=$1', [photo])).rows[0].n).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM offer_photos WHERE offer_id=$1 AND photo_id=$2', [offerId, photo])).rows[0].n).toBe(1);
    expect((await loadReport(receipt, { database: db, clock })).id).toBe(receipt);
    expect(await readReportPhoto(receipt, photo, 'display', { database: db, storage: storage() })).not.toBeNull();
  });
});

describe('deleted Offers never come back through a Seller path (§5.4, AC 10)', () => {
  it('refuses reconfirm, switch-on, edits, point price and a ChangeSet proposed before the deletion', async () => {
    const plums = await card('Архив сливы', points, [800, 800]);
    const [first, second] = plums.offerIds as [string, string];
    // Proposed before «Удалить», confirmed after.
    const pending = await createOfferManagementChangeSet(SELLER.id, first, sellerOfferChangeBodySchema.parse({ action: 'deactivate_offer' }), { database: db });
    await deleteArchivedCard(SELLER.id, plums.cardId, { expectedRevisions: await revisions(plums.cardId) }, deps);

    await expect(confirmSellerChangeSet(SELLER.id, pending.id, { database: db, clock })).rejects.toBeInstanceOf(OfferNotFoundError);
    await expect(reconfirmCards(SELLER.id, [plums.cardId], { database: db, clock })).rejects.toBeInstanceOf(OfferNotFoundError);
    await expect(createOfferManagementChangeSet(SELLER.id, second, sellerOfferChangeBodySchema.parse({ action: 'activate_offer' }), { database: db }))
      .rejects.toBeInstanceOf(OfferNotFoundError);
    await expect(pointPriceChangeSet(SELLER.id, first, { revision: 3, price: '900' }, { database: db })).rejects.toBeInstanceOf(OfferNotFoundError);
    await expect(updateCardChangeSet(SELLER.id, plums.cardId, cardUpdateBodySchema.parse({
      ...base, productId: null, photoIds: [], title: 'Архив сливы', price: '900',
      offers: [{ offerId: first, revision: 3, applyPrice: true }], addPoints: [],
    }), { database: db })).rejects.toBeInstanceOf(CardNotFoundError);
    for (const id of plums.offerIds) expect(await row(id)).toMatchObject({ status: 'inactive', deleted_reason: 'seller' });

    // The database itself refuses to switch a deleted Offer back on.
    await expect(pool.query("UPDATE offers SET status='active' WHERE id=$1", [first])).rejects.toThrow(/offers_deletion_valid/);
  });

  it('keeps reconfirm refusing a card whose remaining point is switched off', async () => {
    const figs = await card('Архив инжир', points, [800, 800]);
    await switchOff(figs.offerIds[1]!);
    await deleteArchivedCard(SELLER.id, figs.cardId, { expectedRevisions: await revisions(figs.cardId) }, deps);
    await expect(reconfirmCards(SELLER.id, [figs.cardId], { database: db, clock })).rejects.toBeInstanceOf(OfferAlreadyInactiveError);
  });
});

describe('restore from the archive (§4.4)', () => {
  it('returns the card to buyers with one reconfirm', async () => {
    const dates = await card('Архив финики', [points[0]!], [400]);
    expect((await searchOffers('Архив финики', db, { clock, validityPeriodHours: 168 })).offers).toEqual([]);
    await reconfirmCards(SELLER.id, [dates.cardId], { database: db, clock });
    expect((await sellerOffers(dates.cardId))[0]!.archive).toBeNull();
    expect((await searchOffers('Архив финики', db, { clock, validityPeriodHours: 168 })).offers.map((offer) => offer.id)).toEqual(dates.offerIds);
  });
});

describe('pnpm offers:archive-purge (§4.6)', () => {
  it('deletes only expired archived cards; dry run changes nothing; a second run finds nothing', async () => {
    const expired = await card('Архив лук', [points[0]!], [336 + 720 + 1]);
    const notYet = await card('Архив чеснок', [points[0]!], [336 + 720 - 1]);
    const partly = await card('Архив укроп', points, [336 + 720 + 5, 336 + 720 - 5]);
    const off = await card('Архив перец', [points[0]!], [3000]);
    await pool.query('UPDATE offers SET status=$1 WHERE id=$2', ['inactive', off.offerIds[0]]);
    const removed = await card('Архив мята', [points[0]!], [3000]);
    await removeCard(OPERATOR.id, removed.cardId, { reason: 'other', comment: null }, { database: db });
    const withOff = await card('Архив редис', points, [3000, 3000]);
    await switchOff(withOff.offerIds[1]!);

    const candidates = (await findExpiredArchivedCards(db, NOW, { archiveHours: 336, retentionHours: 720 })).map((c) => c.cardId);
    expect(candidates).toEqual(expect.arrayContaining([expired.cardId, withOff.cardId]));
    for (const id of [notYet.cardId, partly.cardId, off.cardId, removed.cardId]) expect(candidates).not.toContain(id);

    const dry = await purgeExpiredArchivedCards(db, { now: NOW, dryRun: true, ...settings });
    expect(dry.candidates).toBeGreaterThanOrEqual(2);
    expect(dry.cardsDeleted).toBe(0);
    expect(await row(expired.offerIds[0]!)).toMatchObject({ status: 'active', deleted_at: null });

    const live = await purgeExpiredArchivedCards(db, { now: NOW, dryRun: false, ...settings });
    expect(live.cardsDeleted).toBeGreaterThanOrEqual(2);
    expect(await row(expired.offerIds[0]!)).toMatchObject({ status: 'inactive', deleted_reason: 'archive_expiry', deleted_at: NOW });
    expect(await row(withOff.offerIds[0]!)).toMatchObject({ deleted_reason: 'archive_expiry' });
    expect(await row(withOff.offerIds[1]!)).toMatchObject({ status: 'inactive', deleted_at: null });
    for (const kept of [notYet, partly, removed]) for (const id of kept.offerIds) expect(await row(id)).toMatchObject({ status: 'active', deleted_at: null });
    expect(await row(off.offerIds[0]!)).toMatchObject({ status: 'inactive', deleted_at: null });

    expect(await purgeExpiredArchivedCards(db, { now: NOW, dryRun: false, ...settings })).toMatchObject({ candidates: 0, cardsDeleted: 0 });
  });

  it('skips a card the Seller restored after the selection (re-checked under the lock)', async () => {
    const onion = await card('Архив шпинат', [points[0]!], [336 + 720 + 10]);
    const [candidate] = (await findExpiredArchivedCards(db, NOW, { archiveHours: 336, retentionHours: 720 })).filter((c) => c.cardId === onion.cardId);
    expect(candidate).toBeDefined();
    await reconfirmCards(SELLER.id, [onion.cardId], { database: db, clock });
    expect(await purgeArchivedCard(db, candidate!, NOW, { archiveHours: 336, retentionHours: 720 })).toBeNull();
    expect(await row(onion.offerIds[0]!)).toMatchObject({ status: 'active', deleted_at: null });
  });
});
