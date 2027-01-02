import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '../../src/db/client';
import { createPublicPhotoSync, type PublicPhotoSync } from '../../src/modules/media/application/public-photo-sync.runtime';
import { syncPublicPhotos } from '../../src/modules/media/application/sync-public-photos';
import { uploadPhoto } from '../../src/modules/media/application/upload-photo';
import { PUBLIC_PHOTO_SYNC_CHANNEL } from '../../src/modules/media/config/public-photos.config';
import { createDiskPhotoStorage } from '../../src/modules/media/storage/photo-storage';
import { createOwnedLocation } from '../../src/modules/locations/application/create-owned-location';
import { removeCard, restoreCard } from '../../src/modules/moderation/application/operator-post-check';
import { listOwnedOffers } from '../../src/modules/offers/application/list-owned-offers';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { createOfferManagementChangeSet } from '../../src/modules/seller-input/application/create-offer-management-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { sellerOfferChangeBodySchema } from '../../src/modules/seller-input/contracts/seller-change-set.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase, testDatabaseUrl } from './database';
import { withMigrationTestDatabase } from './migration-test-database';

// perf-photos (docs/slices/perf-photos/SLICE_CONTRACT.md §7): the sync on a temporary directory, the LISTEN signals with
// reconnection, raw SQL changes, the 0038 -> 0039 upgrade, and PHOTO_STORAGE_DIR left byte for byte as it was.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0039_public_photo_notify';

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
let workspace: string;
let source: string;
let target: string;

const T0 = new Date('2026-12-17T06:00:00.000Z');
const clock = () => T0;
const SELLER = { id: '75000000-0000-4000-8000-000000000001', phone: '+77010007501' };
const OPERATOR = { id: '75000000-0000-4000-8000-000000000002', phone: '+77010007502' };
const base = { productId: null, unit: { code: 'kg' }, pack: null, sellerComment: null };

function fileOf(directory: string, photoId: string, variant: 'display' | 'thumb') {
  return join(directory, photoId.slice(0, 2), `${photoId}.${variant}.webp`);
}

async function exists(file: string) {
  try {
    await readFile(file);
    return true;
  } catch {
    return false;
  }
}

// Which of the given photos have their copies in the public directory: both variants, one, or none.
async function publicState(photoIds: string[]) {
  const state: Record<string, 'both' | 'partial' | 'none'> = {};
  for (const id of photoIds) {
    const present = [await exists(fileOf(target, id, 'display')), await exists(fileOf(target, id, 'thumb'))];
    state[id] = present.every(Boolean) ? 'both' : present.some(Boolean) ? 'partial' : 'none';
  }
  return state;
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return Date.now() - start;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Condition not met within ${timeoutMs} ms`);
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

async function cleanup() {
  const sellers = `SELECT id FROM sellers WHERE owner_user_id='${SELLER.id}'`;
  await pool.query(`DELETE FROM offer_card_removals WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets s ON s.id=i.change_set_id WHERE s.seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellers}))`);
  await pool.query('DELETE FROM photos WHERE owner_user_id=$1', [SELLER.id]);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${sellers})`);
  await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [SELLER.id]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [[SELLER.id, OPERATOR.id], [SELLER.phone, OPERATOR.phone]]);
}

async function image(red: number) {
  return sharp({ create: { width: 800, height: 600, channels: 3, background: { r: red, g: 90, b: 40 } } }).jpeg().toBuffer();
}

const storage = () => createDiskPhotoStorage(source);

async function upload(red: number) {
  return (await uploadPhoto(SELLER.id, await image(red), { database: db, storage: storage() })).id;
}

async function publishCard(title: string, points: string[], photoIds: string[]) {
  const proposal = await createCardChangeSet(SELLER.id, cardCreateBodySchema.parse({
    ...base, title, price: '3000', photoIds, points: points.map((locationId) => ({ locationId })),
  }), { database: db });
  await confirmSellerChangeSet(SELLER.id, proposal.id, { database: db, clock });
  const offers = (await listOwnedOffers(SELLER.id, { database: db, clock })).filter((offer) => offer.product.name === title);
  return { cardId: offers[0]!.cardId, offerIds: offers.map((offer) => offer.id) };
}

async function manageOffer(offerId: string, action: 'deactivate_offer' | 'activate_offer') {
  const proposal = await createOfferManagementChangeSet(SELLER.id, offerId, sellerOfferChangeBodySchema.parse({ action }), { database: db });
  await confirmSellerChangeSet(SELLER.id, proposal.id, { database: db, clock });
}

type Fixture = {
  shared: string; second: string; partly: string; lone: string; unattached: string;
  shoes: { cardId: string; offerIds: string[] }; fish: { cardId: string; offerIds: string[] };
  partlyCard: { cardId: string; offerIds: string[] };
};
let fixture: Fixture;
let originals: Record<string, string>;

beforeAll(async () => {
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
  workspace = await mkdtemp(join(tmpdir(), 'kaida-perf-photos-'));
  source = join(workspace, 'photos');
  target = join(workspace, 'public-photos');
  await cleanup();
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,$3),($4,$5,$3)', [SELLER.id, SELLER.phone, T0, OPERATOR.id, OPERATOR.phone]);
  const seller = await setupSeller(SELLER.id, {
    seller: { displayName: 'Perf photos seller' },
    location: { name: 'Фото А', type: 'shop', addressText: 'Almaty A' },
  }, { database: db });
  const second = await createOwnedLocation(SELLER.id, { name: 'Фото Б', type: 'shop', addressText: 'Almaty B' }, { database: db });
  const points = [seller.locations[0]!.id, second.id];
  const [shared, secondPhoto, partly, lone, unattached] = [await upload(10), await upload(60), await upload(110), await upload(160), await upload(210)];
  // «shared» is one photo on the two Offers of one card (two points); «second» and «lone» are on the fish card.
  const shoes = await publishCard('Фото кроссовки', points, [shared]);
  const fish = await publishCard('Фото рыба', [points[0]!], [secondPhoto, lone]);
  const partlyCard = await publishCard('Фото без превью', [points[1]!], [partly]);
  // A photo row whose thumb file is gone: the sync skips the missing variant and goes on.
  await unlink(fileOf(source, partly, 'thumb'));
  fixture = { shared, second: secondPhoto, partly, lone, unattached, shoes, fish, partlyCard };
  originals = await snapshot(source);
}, 60000);

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  // AC6: no scenario wrote, renamed or deleted anything in PHOTO_STORAGE_DIR.
  const after = await snapshot(source);
  await cleanup();
  await pool.end();
  await rm(workspace, { recursive: true, force: true });
  expect(after).toEqual(originals);
});

describe('perf-photos: syncPublicPhotos on a temporary directory', () => {
  it('copies exactly both variants of every public photo, skips a missing source file, leaves foreign files, is idempotent', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mkdir(join(target, 'zz'), { recursive: true });
    await writeFile(join(target, 'README.txt'), 'foreign');
    await writeFile(join(target, 'zz', 'note.webp'), 'foreign');
    const { shared, second, partly, lone, unattached } = fixture;

    const first = await syncPublicPhotos({ database: db, sourceDirectory: source, publicDirectory: target });
    expect(await publicState([shared, second, lone, partly, unattached])).toEqual({
      [shared]: 'both', [second]: 'both', [lone]: 'both', [partly]: 'partial', [unattached]: 'none',
    });
    expect(await exists(fileOf(target, partly, 'display'))).toBe(true);
    expect(first.copied).toBeGreaterThanOrEqual(7);
    expect(errors.mock.calls.some(([message]) => String(message).includes(partly))).toBe(true);
    for (const id of [shared, second, lone]) {
      for (const variant of ['display', 'thumb'] as const) {
        expect(await readFile(fileOf(target, id, variant))).toEqual(await readFile(fileOf(source, id, variant)));
      }
    }

    const again = await syncPublicPhotos({ database: db, sourceDirectory: source, publicDirectory: target });
    expect({ copied: again.copied, removed: again.removed }).toEqual({ copied: 0, removed: 0 });
    expect(await readFile(join(target, 'README.txt'), 'utf8')).toBe('foreign');
    expect(await readFile(join(target, 'zz', 'note.webp'), 'utf8')).toBe('foreign');
  });

  it('removes the copy of a photo that is no longer public, and a link or a stale temporary file under a photo name', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unattached, lone } = fixture;
    // A copy left over from an earlier state (now not public) and a link planted under a public photo's name.
    await mkdir(join(target, unattached.slice(0, 2)), { recursive: true });
    await copyFile(fileOf(source, unattached, 'display'), fileOf(target, unattached, 'display'));
    await unlink(fileOf(target, lone, 'thumb'));
    await symlink(fileOf(source, unattached, 'thumb'), fileOf(target, lone, 'thumb'));
    const temporary = `${fileOf(target, lone, 'display')}.public-12345.tmp`;
    await writeFile(temporary, 'half');

    const result = await syncPublicPhotos({ database: db, sourceDirectory: source, publicDirectory: target });
    expect(result.removed).toBeGreaterThanOrEqual(2);
    expect(await publicState([unattached, lone])).toEqual({ [unattached]: 'none', [lone]: 'both' });
    expect(await readFile(fileOf(target, lone, 'thumb'))).toEqual(await readFile(fileOf(source, lone, 'thumb')));
    expect(await exists(temporary)).toBe(false);
  });
});

describe('perf-photos: LISTEN-driven sync', () => {
  let sync: PublicPhotoSync | null = null;

  afterEach(async () => {
    await sync?.stop();
    sync = null;
  });

  function start(options: { reconnectDelayMs?: number } = {}) {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The safety-net interval is set far away, so only the database signals can make these copies converge.
    sync = createPublicPhotoSync({
      connectionString: testDatabaseUrl(), database: db, sourceDirectory: source, publicDirectory: target,
      intervalMs: 3_600_000, debounceMs: 50, reconnectDelayMs: options.reconnectDelayMs ?? 200,
    });
    return sync;
  }

  async function listening() {
    const rows = (await pool.query("SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND query = $1", [`LISTEN ${PUBLIC_PHOTO_SYNC_CHANNEL}`])).rows;
    return rows.map((row) => row.pid as number);
  }

  it('application changes: deactivation, operator removal, return and activation — within 5 seconds, a shared photo stays while one Offer is public', async () => {
    const { shared, second, lone, shoes, fish } = fixture;
    await start().idle();
    await waitFor(async () => (await listening()).length === 1, 5000);
    expect(await publicState([shared, second, lone])).toEqual({ [shared]: 'both', [second]: 'both', [lone]: 'both' });

    await manageOffer(shoes.offerIds[0]!, 'deactivate_offer');
    await new Promise((resolve) => setTimeout(resolve, 500));
    await sync!.idle();
    expect((await publicState([shared]))[shared]).toBe('both');
    await manageOffer(shoes.offerIds[1]!, 'deactivate_offer');
    await waitFor(async () => (await publicState([shared]))[shared] === 'none', 5000);
    await manageOffer(shoes.offerIds[0]!, 'activate_offer');
    await waitFor(async () => (await publicState([shared]))[shared] === 'both', 5000);

    await removeCard(OPERATOR.id, fish.cardId, { reason: 'photo_mismatch', comment: null }, { database: db });
    await waitFor(async () => Object.values(await publicState([second, lone])).every((state) => state === 'none'), 5000);
    await restoreCard(OPERATOR.id, fish.cardId, { database: db });
    await waitFor(async () => Object.values(await publicState([second, lone])).every((state) => state === 'both'), 5000);
    await manageOffer(shoes.offerIds[1]!, 'activate_offer');
  }, 30000);

  it('raw SQL changes bypassing the application give the same result', async () => {
    const { shared, second, lone, unattached, shoes, fish, partlyCard } = fixture;
    await start().idle();
    await waitFor(async () => (await listening()).length === 1, 5000);
    const state = async (id: string) => (await publicState([id]))[id];

    // a photo taken off an Offer
    await pool.query('DELETE FROM offer_photos WHERE offer_id=$1 AND photo_id=$2', [fish.offerIds[0], lone]);
    await waitFor(async () => (await state(lone)) === 'none', 5000);
    expect(await state(second)).toBe('both');
    // a new photo on an active Offer
    await pool.query('INSERT INTO offer_photos(offer_id,photo_id,position) VALUES($1,$2,1)', [fish.offerIds[0], unattached]);
    await waitFor(async () => (await state(unattached)) === 'both', 5000);
    // an Offer moved onto a card the operator removed
    await removeCard(OPERATOR.id, partlyCard.cardId, { reason: 'other', comment: null }, { database: db });
    await pool.query('UPDATE offers SET card_id=$2 WHERE id=$1', [fish.offerIds[0], partlyCard.cardId]);
    await waitFor(async () => (await state(second)) === 'none' && (await state(unattached)) === 'none', 5000);
    await pool.query('UPDATE offers SET card_id=$2 WHERE id=$1', [fish.offerIds[0], fish.cardId]);
    await waitFor(async () => (await state(second)) === 'both', 5000);
    // status changed directly; then both Offers of the shared photo at once
    await pool.query("UPDATE offers SET status='inactive' WHERE id=$1", [fish.offerIds[0]]);
    await waitFor(async () => (await state(second)) === 'none', 5000);
    await pool.query("UPDATE offers SET status='active' WHERE id=$1", [fish.offerIds[0]]);
    await pool.query("UPDATE offers SET status='inactive' WHERE id = ANY($1::uuid[])", [shoes.offerIds]);
    await waitFor(async () => (await state(shared)) === 'none' && (await state(second)) === 'both', 5000);
    await pool.query("UPDATE offers SET status='active' WHERE id = ANY($1::uuid[])", [shoes.offerIds]);
    await waitFor(async () => (await state(shared)) === 'both', 5000);

    // put the fixture back for later tests
    await pool.query('DELETE FROM offer_photos WHERE offer_id=$1 AND photo_id=$2', [fish.offerIds[0], unattached]);
    await pool.query('INSERT INTO offer_photos(offer_id,photo_id,position) VALUES($1,$2,1)', [fish.offerIds[0], lone]);
    await restoreCard(OPERATOR.id, partlyCard.cardId, { database: db });
    await waitFor(async () => (await state(lone)) === 'both' && (await state(unattached)) === 'none', 5000);
  }, 60000);

  it('a lost LISTEN connection is opened again and a change made meanwhile still arrives', async () => {
    const { second, fish } = fixture;
    await start({ reconnectDelayMs: 1000 }).idle();
    await waitFor(async () => (await listening()).length === 1, 5000);
    const [pid] = await listening();
    await pool.query('SELECT pg_terminate_backend($1)', [pid]);
    // The change lands while nobody listens (the reconnect waits a second); the run after reconnection catches it.
    await pool.query("UPDATE offers SET status='inactive' WHERE id=$1", [fish.offerIds[0]]);
    const elapsed = await waitFor(async () => (await publicState([second]))[second] === 'none', 60000);
    expect(elapsed).toBeLessThan(60000);
    const now = await listening();
    expect(now).toHaveLength(1);
    expect(now[0]).not.toBe(pid);
    await pool.query("UPDATE offers SET status='active' WHERE id=$1", [fish.offerIds[0]]);
    await waitFor(async () => (await publicState([second]))[second] === 'both', 5000);
  }, 70000);

  it('a signal during a run causes one more run, so a burst of changes still converges', async () => {
    const { shared, shoes } = fixture;
    await start().idle();
    await waitFor(async () => (await listening()).length === 1, 5000);
    for (let i = 0; i < 6; i++) {
      await pool.query(`UPDATE offers SET status='${i % 2 === 0 ? 'inactive' : 'active'}' WHERE id = ANY($1::uuid[])`, [shoes.offerIds]);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    await pool.query("UPDATE offers SET status='inactive' WHERE id = ANY($1::uuid[])", [shoes.offerIds]);
    await waitFor(async () => (await publicState([shared]))[shared] === 'none', 5000);
    await pool.query("UPDATE offers SET status='active' WHERE id = ANY($1::uuid[])", [shoes.offerIds]);
    await waitFor(async () => (await publicState([shared]))[shared] === 'both', 5000);
  }, 30000);
});

describe('perf-photos 0038 -> 0039 upgrade on PostgreSQL 18', () => {
  async function createPreMigrationFolder() {
    const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 39)!.tag).toBe(TAG);
    const before = journal.entries.filter((entry) => entry.idx < 39);
    const folder = await mkdtemp(join(tmpdir(), 'kaida-perf-photos-pre-'));
    await mkdir(join(folder, 'meta'));
    for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
    await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
    return folder;
  }

  it('changes no data row, adds the notify triggers, and every relevant change sends a signal', async () => {
    await withMigrationTestDatabase({ name: 'kaida_perf_photos_upgrade_test' }, async (migrationPool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      const id = (n: number) => `c9390000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      await migrationPool.query("INSERT INTO users(id,phone_e164,created_at) VALUES($1,'+77000939001',now())", [id(1)]);
      await migrationPool.query("INSERT INTO sellers(id,display_name,owner_user_id) VALUES($1,'Продавец',$2)", [id(11), id(1)]);
      await migrationPool.query("INSERT INTO locations(id,seller_id,name,type,address_text) VALUES($1,$2,'Точка','shop','ул. 1')", [id(21), id(11)]);
      await migrationPool.query(`INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
        VALUES ($1,$3,$4,'active','2026-12-01T00:00:00Z','Груши','груши',$1,1000,'KZT','kg'),
               ($2,$3,$4,'inactive','2026-12-01T00:00:00Z','Сыр','сыр',$2,1000,'KZT','kg')`, [id(31), id(32), id(11), id(21)]);
      await migrationPool.query('INSERT INTO photos(id,owner_user_id,width,height) VALUES($1,$3,600,400),($2,$3,600,400)', [id(51), id(52), id(1)]);
      await migrationPool.query('INSERT INTO offer_photos(offer_id,photo_id,position) VALUES($1,$3,0),($2,$4,0)', [id(31), id(32), id(51), id(52)]);
      const tables = ['users', 'sellers', 'locations', 'offers', 'photos', 'offer_photos'];
      const dump = async () => Object.fromEntries(await Promise.all(tables.map(async (table) =>
        [table, (await migrationPool.query(`SELECT * FROM ${table} ORDER BY 1, 2`)).rows] as const)));
      const before = await dump();

      await migrate(rawDb, { migrationsFolder: MIGRATIONS });
      await migrate(rawDb, { migrationsFolder: MIGRATIONS });
      // Later additive migrations add nullable columns to sellers/locations/offers/photos — 0041 (B-MARKET-TEXT),
      // 0042 (S-TG-CONTACT), 0043 (S-ARCHIVE), 0045 (PH5 photo quota release), and 0047 (admin-rbac-test-mode):
      // they must be NULL on every pre-existing row, and every older column must stay identical.
      const after = await dump();
      const sellersAfter = (after.sellers as Array<Record<string, unknown>>).map((row) => {
        const rest = { ...row };
        expect(rest).toHaveProperty('test_batch_id', null);
        delete rest.test_batch_id;
        return rest;
      });
      const marketColumns = ['market_id', 'market_custom_name', 'market_pavilion', 'market_row', 'market_stall', 'market_landmark', 'telegram_verified_at', 'test_batch_id'];
      const locationsAfter = (after.locations as Array<Record<string, unknown>>).map((row) => {
        const rest = { ...row };
        for (const column of marketColumns) {
          expect(rest).toHaveProperty(column, null);
          delete rest[column];
        }
        return rest;
      });
      const offersAfter = (after.offers as Array<Record<string, unknown>>).map((row) => {
        const rest = { ...row };
        for (const column of ['deleted_at', 'deleted_reason', 'test_batch_id']) {
          expect(rest).toHaveProperty(column, null);
          delete rest[column];
        }
        return rest;
      });
      const photosAfter = (after.photos as Array<Record<string, unknown>>).map((row) => {
        const rest = { ...row };
        for (const column of ['released_at', 'test_batch_id']) {
          expect(rest).toHaveProperty(column, null);
          delete rest[column];
        }
        return rest;
      });
      expect({ ...after, sellers: sellersAfter, locations: locationsAfter, offers: offersAfter, photos: photosAfter }).toEqual(before);
      const triggers = (await migrationPool.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%notify_public_photos' ORDER BY tgname`)).rows.map((row) => row.tgname);
      expect(triggers).toEqual(['offer_photos_notify_public_photos', 'offers_notify_public_photos', 'offers_truncate_notify_public_photos']);

      const targetUrl = new URL(testDatabaseUrl());
      targetUrl.pathname = '/kaida_perf_photos_upgrade_test';
      const listener = new Client({ connectionString: targetUrl.toString() });
      await listener.connect();
      try {
        const received: string[] = [];
        listener.on('notification', (message) => received.push(message.channel));
        await listener.query(`LISTEN ${PUBLIC_PHOTO_SYNC_CHANNEL}`);
        const signals = async (statement: string, params: unknown[] = []) => {
          received.length = 0;
          await migrationPool.query(statement, params);
          await new Promise((resolve) => setTimeout(resolve, 200));
          return received.length;
        };
        expect(await signals("UPDATE offers SET status='active' WHERE id=$1", [id(32)])).toBe(1);
        expect(await signals('UPDATE offers SET card_id=$2 WHERE id=$1', [id(32), id(31)])).toBe(1);
        expect(await signals('DELETE FROM offer_photos WHERE offer_id=$1', [id(32)])).toBe(1);
        expect(await signals('INSERT INTO offer_photos(offer_id,photo_id,position) VALUES($1,$2,0)', [id(32), id(52)])).toBe(1);
        // a statement touching many rows sends one signal; a change of an unrelated column sends none
        expect(await signals("UPDATE offers SET status='inactive' WHERE seller_id=$1", [id(11)])).toBe(1);
        expect(await signals("UPDATE offers SET title='Груши свежие' WHERE id=$1", [id(31)])).toBe(0);
        expect(await signals('TRUNCATE offer_photos')).toBe(1);
        expect(await signals('DELETE FROM offers WHERE id=$1', [id(32)])).toBe(1);
      } finally {
        await listener.end();
      }
    });
  }, 120000);
});
