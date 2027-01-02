import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '../../src/db/client';
import * as schema from '../../src/db/schema';
import { findNearbyOffers } from '../../src/modules/discovery/application/find-nearby-offers';
import { NEARBY_LIMIT_DEFAULT } from '../../src/modules/discovery/config/discovery.config';
import { findNearbyAreaLocations, findVisibleDiscoveryCandidates, haversineMetersSql } from '../../src/modules/discovery/infrastructure/discovery.repository';
import { rankNearbyOffers, selectNearbyCandidates } from '../../src/modules/discovery/ranking/nearby-discovery';
import { ageingSince, readActualityPolicy } from '../../src/modules/offers/actuality/actuality';
import { locations } from '../../src/modules/locations/db/locations.table';
import { findOffersByProductOrTitleWords } from '../../src/modules/search/infrastructure/search.repository';
import { distanceMetersForRanking, haversineDistanceMeters } from '../../src/modules/search/ranking/search-ranking';
import { getWordFormDictionary } from '../../src/modules/search/word-forms/word-forms';
import { syncWordFormGroups } from '../../src/modules/search/word-forms/sync-word-form-groups';
import { eq } from 'drizzle-orm';
import { connectTestDatabase } from './database';
import { withMigrationTestDatabase } from './migration-test-database';

// perf-search-geo (docs/slices/perf-search-geo/SLICE_CONTRACT.md): derived columns, their triggers, the runtime word-form
// sync, the geo-bounded Nearby query and the index use of Search and Nearby, on real PostgreSQL 18.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0038_perf_search_geo';
const R = 6_371_008.8;
const HOUR = 3600_000;

function offsetPoint(from: { latitude: number; longitude: number }, meters: number, bearingDegrees: number) {
  const d = meters / R;
  const theta = bearingDegrees * Math.PI / 180;
  const phi1 = from.latitude * Math.PI / 180;
  const lambda1 = from.longitude * Math.PI / 180;
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(d) + Math.cos(phi1) * Math.sin(d) * Math.cos(theta));
  const lambda2 = lambda1 + Math.atan2(Math.sin(theta) * Math.sin(d) * Math.cos(phi1), Math.cos(d) - Math.sin(phi1) * Math.sin(phi2));
  return { latitude: phi2 * 180 / Math.PI, longitude: ((lambda2 * 180 / Math.PI + 540) % 360) - 180 };
}

function northOf(from: { latitude: number; longitude: number }, meters: number) {
  return { latitude: from.latitude + meters / R * 180 / Math.PI, longitude: from.longitude };
}

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 38)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 38);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-perf-search-geo-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

describe('perf-search-geo: CC BY-SA 3.0 boundary', () => {
  it('no migration holds a row of word-forms.v1.csv: the lookup is filled only at runtime from the data file', async () => {
    const dictionary = getWordFormDictionary();
    const groupNames = new Set(dictionary.entries().map(([, group]) => group));
    for (const file of (await readdir(MIGRATIONS)).filter((name) => name.endsWith('.sql'))) {
      const text = await readFile(join(MIGRATIONS, file), 'utf8');
      for (const group of groupNames) expect(text.includes(group), `${file} contains ${group}`).toBe(false);
    }
  });
});

describe('perf-search-geo 0037 -> 0038 upgrade on PostgreSQL 18', () => {
  it('backfills cover photo and operator removal, leaves search_groups to the runtime sync, which is idempotent', async () => {
    await withMigrationTestDatabase({ name: 'kaida_perf_search_geo_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      const id = (n: number) => `c9380000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      const ids = {
        owner: id(1), operator: id(2), seller: id(11), location: id(21),
        pears: id(31), removed: id(32), restored: id(33), photographed: id(34),
        removedCard: id(42), restoredCard: id(43), photo0: id(51), photo1: id(52), removal: id(61), restoredRemoval: id(62),
      };
      await pool.query('INSERT INTO users(id,phone_e164,created_at) VALUES($1,$2,now()),($3,$4,now())',
        [ids.owner, '+77000938001', ids.operator, '+77000938002']);
      await pool.query('INSERT INTO sellers(id,display_name,owner_user_id) VALUES($1,$2,$3)', [ids.seller, 'Продавец', ids.owner]);
      await pool.query("INSERT INTO locations(id,seller_id,name,type,address_text,latitude,longitude) VALUES($1,$2,'Точка','shop','ул. 1',43.25,76.95)", [ids.location, ids.seller]);
      await pool.query(`INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
        VALUES ($1,$5,$6,'active','2026-12-01T00:00:00Z','Копченые груши','копченые груши',$1,1000,'KZT','kg'),
               ($2,$5,$6,'active','2026-12-01T00:00:00Z','Сыр','сыр',$7,1000,'KZT','kg'),
               ($3,$5,$6,'active','2026-12-01T00:00:00Z','Мясо','мясо',$8,1000,'KZT','kg'),
               ($4,$5,$6,'active','2026-12-01T00:00:00Z','Товар 10','товар 10',$4,1000,'KZT','kg')`,
      [ids.pears, ids.removed, ids.restored, ids.photographed, ids.seller, ids.location, ids.removedCard, ids.restoredCard]);
      await pool.query('INSERT INTO photos(id,owner_user_id,width,height) VALUES($1,$3,600,400),($2,$3,600,400)', [ids.photo0, ids.photo1, ids.owner]);
      await pool.query('INSERT INTO offer_photos(offer_id,photo_id,position) VALUES($1,$2,0),($1,$3,1)', [ids.photographed, ids.photo0, ids.photo1]);
      await pool.query("INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id) VALUES($1,$2,$3,'other',$4)",
        [ids.removal, ids.removedCard, ids.seller, ids.operator]);
      await pool.query(`INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id,removed_at,restored_at,restored_by_user_id)
        VALUES($1,$2,$3,'other',$4,now(),now(),$4)`, [ids.restoredRemoval, ids.restoredCard, ids.seller, ids.operator]);
      const before = (await pool.query('SELECT * FROM offers ORDER BY id')).rows;

      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });
      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });

      const derived = (row: { id: string }) => ({
        cover_photo_id: row.id === ids.photographed ? ids.photo0 : null,
        is_operator_removed: row.id === ids.removed,
        search_groups: [] as string[],
        // seller-archive (0043): later additive columns, NULL on every upgraded Offer.
        deleted_at: null,
        deleted_reason: null,
        // admin-rbac-test-mode (0047): later additive column, NULL on every upgraded Offer.
        test_batch_id: null,
      });
      expect((await pool.query('SELECT * FROM offers ORDER BY id')).rows).toEqual(before.map((row) => ({ ...row, ...derived(row) })));
      expect((await pool.query("SELECT count(*)::int AS n FROM pg_extension WHERE extname = 'pg_trgm'")).rows[0].n).toBe(1);
      // the migration itself writes no dictionary row
      expect((await pool.query('SELECT count(*)::int AS n FROM word_form_groups')).rows[0].n).toBe(0);
      const indexes = (await pool.query("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname IN ('offers_product_visible_idx','offers_location_visible_idx','offers_seller_visible_idx','offers_visible_confirmed_idx','offers_title_search_trgm_idx','offers_search_groups_gin_idx','locations_lat_lng_idx') ORDER BY indexname")).rows.map((row) => row.indexname);
      expect(indexes).toEqual(['locations_lat_lng_idx', 'offers_location_visible_idx', 'offers_product_visible_idx', 'offers_search_groups_gin_idx', 'offers_seller_visible_idx', 'offers_title_search_trgm_idx', 'offers_visible_confirmed_idx']);

      const dictionary = getWordFormDictionary();
      const first = await syncWordFormGroups(pool);
      expect(first).toEqual({ formsUpserted: dictionary.formCount, formsDeleted: 0, offersUpdated: 3 });
      expect((await pool.query('SELECT count(*)::int AS n FROM word_form_groups')).rows[0].n).toBe(dictionary.formCount);
      const groups = Object.fromEntries((await pool.query('SELECT id, search_groups FROM offers')).rows.map((row) => [row.id, row.search_groups]));
      expect(groups).toEqual({
        [ids.pears]: ['груша|NOUN', 'копченый|ADJF'],
        [ids.removed]: ['сыр|NOUN'],
        [ids.restored]: ['мясо|NOUN'],
        [ids.photographed]: [],
      });
      const synced = (await pool.query('SELECT * FROM offers ORDER BY id')).rows;
      expect(await syncWordFormGroups(pool)).toEqual({ formsUpserted: 0, formsDeleted: 0, offersUpdated: 0 });
      expect((await pool.query('SELECT * FROM offers ORDER BY id')).rows).toEqual(synced);

      // a form dropped from the file disappears from the table and from the Offers on the next sync
      const reduced = { ...dictionary, entries: () => dictionary.entries().filter(([form]) => form !== 'сыр') };
      expect(await syncWordFormGroups(pool, reduced)).toEqual({ formsUpserted: 0, formsDeleted: 1, offersUpdated: 1 });
      expect((await pool.query('SELECT search_groups FROM offers WHERE id=$1', [ids.removed])).rows[0].search_groups).toEqual([]);
      expect(await syncWordFormGroups(pool)).toEqual({ formsUpserted: 1, formsDeleted: 0, offersUpdated: 1 });
    });
  }, 120000);
});

describe('perf-search-geo on the live test database', () => {
  let connection: Awaited<ReturnType<typeof connectTestDatabase>>;
  let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
  let db: Database;
  const userId = randomUUID();
  const sellerId = randomUUID();
  const locationId = randomUUID();
  const changeSetId = randomUUID();
  const created = { sellers: [sellerId] as string[], products: [] as string[] };

  async function addOffer(values: { id?: string; cardId?: string; title?: string; titleSearch?: string; seller?: string; location?: string; confirmedAt?: Date; productId?: string | null }) {
    const offerId = values.id ?? randomUUID();
    await pool.query(
      `INSERT INTO offers(id,product_id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
       VALUES($1,$2,$3,$4,'active',$5,$6,$7,$8,1000,'KZT','kg')`,
      [offerId, values.productId ?? null, values.seller ?? sellerId, values.location ?? locationId, values.confirmedAt ?? new Date(),
        values.title ?? 'Товар', values.titleSearch ?? 'товар', values.cardId ?? offerId],
    );
    return offerId;
  }
  async function derived(offerId: string) {
    return (await pool.query('SELECT cover_photo_id, is_operator_removed, search_groups FROM offers WHERE id=$1', [offerId])).rows[0];
  }

  beforeAll(async () => {
    connection = await connectTestDatabase();
    pool = connection.pool;
    db = connection.db;
    await pool.query('INSERT INTO users(id,phone_e164,created_at) VALUES($1,$2,now())', [userId, `+7709${String(Date.now()).slice(-7)}`]);
    await pool.query('INSERT INTO sellers(id,display_name,owner_user_id) VALUES($1,$2,$3)', [sellerId, 'Perf seller', userId]);
    await pool.query("INSERT INTO locations(id,seller_id,name,type,address_text) VALUES($1,$2,'Perf point','shop','Perf address')", [locationId, sellerId]);
    await pool.query("INSERT INTO seller_change_sets(id,seller_id,status,confirmed_at) VALUES ($1,$2,'confirmed',now())", [changeSetId, sellerId]);
  });

  afterAll(async () => {
    const sellers = created.sellers;
    await pool.query('DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id = ANY($1::uuid[]))', [sellers]);
    await pool.query('DELETE FROM photos WHERE owner_user_id=$1', [userId]);
    await pool.query('DELETE FROM offer_card_removals WHERE seller_id = ANY($1::uuid[])', [sellers]);
    await pool.query('DELETE FROM seller_change_sets WHERE seller_id = ANY($1::uuid[])', [sellers]);
    await pool.query('DELETE FROM offers WHERE seller_id = ANY($1::uuid[])', [sellers]);
    await pool.query('DELETE FROM locations WHERE seller_id = ANY($1::uuid[])', [sellers]);
    await pool.query('DELETE FROM sellers WHERE id = ANY($1::uuid[])', [sellers]);
    await pool.query('DELETE FROM products WHERE id = ANY($1::uuid[])', [created.products]);
    await pool.query('DELETE FROM users WHERE id=$1', [userId]);
    await pool.end();
  });

  it('keeps cover_photo_id in step with position 0 of offer_photos on raw INSERT / UPDATE / DELETE', async () => {
    const offerId = await addOffer({});
    const [p0, p1, p2] = [randomUUID(), randomUUID(), randomUUID()];
    await pool.query('INSERT INTO photos(id,owner_user_id,width,height) VALUES($1,$4,600,400),($2,$4,600,400),($3,$4,600,400)', [p0, p1, p2, userId]);
    expect((await derived(offerId)).cover_photo_id).toBeNull();
    await pool.query('INSERT INTO offer_photos(offer_id,photo_id,position) VALUES($1,$2,1)', [offerId, p1]);
    expect((await derived(offerId)).cover_photo_id).toBeNull();
    await pool.query('INSERT INTO offer_photos(offer_id,photo_id,position) VALUES($1,$2,0)', [offerId, p0]);
    expect((await derived(offerId)).cover_photo_id).toBe(p0);
    // reorder: the second photo becomes the cover
    await pool.query('UPDATE offer_photos SET position = 4 WHERE offer_id=$1 AND position = 0', [offerId]);
    expect((await derived(offerId)).cover_photo_id).toBeNull();
    await pool.query('UPDATE offer_photos SET position = 0 WHERE offer_id=$1 AND position = 1', [offerId]);
    expect((await derived(offerId)).cover_photo_id).toBe(p1);
    // the cover photo itself is replaced in place
    await pool.query('UPDATE offer_photos SET photo_id = $2 WHERE offer_id=$1 AND position = 0', [offerId, p2]);
    expect((await derived(offerId)).cover_photo_id).toBe(p2);
    // a photo moves to another Offer
    const other = await addOffer({});
    await pool.query('UPDATE offer_photos SET offer_id = $2 WHERE offer_id=$1 AND position = 0', [offerId, other]);
    expect((await derived(offerId)).cover_photo_id).toBeNull();
    expect((await derived(other)).cover_photo_id).toBe(p2);
    await pool.query('DELETE FROM offer_photos WHERE offer_id = ANY($1::uuid[])', [[offerId, other]]);
    expect((await derived(offerId)).cover_photo_id).toBeNull();
    expect((await derived(other)).cover_photo_id).toBeNull();
  });

  it('keeps is_operator_removed in step with active card removals for every point of the card', async () => {
    const cardId = randomUUID();
    const first = await addOffer({ cardId });
    const second = await addOffer({ cardId });
    const unrelated = await addOffer({});
    const removal = randomUUID();
    await pool.query("INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id) VALUES($1,$2,$3,'other',$4)", [removal, cardId, sellerId, userId]);
    expect((await derived(first)).is_operator_removed).toBe(true);
    expect((await derived(second)).is_operator_removed).toBe(true);
    expect((await derived(unrelated)).is_operator_removed).toBe(false);
    // a new point of an already removed card is removed from the start
    const third = await addOffer({ cardId });
    expect((await derived(third)).is_operator_removed).toBe(true);
    // an Offer moved onto / away from the removed card
    await pool.query('UPDATE offers SET card_id=$2 WHERE id=$1', [unrelated, cardId]);
    expect((await derived(unrelated)).is_operator_removed).toBe(true);
    await pool.query('UPDATE offers SET card_id=id WHERE id=$1', [unrelated]);
    expect((await derived(unrelated)).is_operator_removed).toBe(false);
    // the operator returns the card
    await pool.query('UPDATE offer_card_removals SET restored_at=now(), restored_by_user_id=$2 WHERE id=$1', [removal, userId]);
    for (const offerId of [first, second, third]) expect((await derived(offerId)).is_operator_removed).toBe(false);
    // removed again, then cleared by a republish of the Seller
    const again = randomUUID();
    await pool.query("INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id) VALUES($1,$2,$3,'other',$4)", [again, cardId, sellerId, userId]);
    expect((await derived(first)).is_operator_removed).toBe(true);
    await pool.query('UPDATE offer_card_removals SET cleared_at=now(), cleared_by_change_set_id=$2 WHERE id=$1', [again, changeSetId]);
    expect((await derived(first)).is_operator_removed).toBe(false);
    // removed once more, then the removal row is deleted
    const deleted = randomUUID();
    await pool.query("INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id) VALUES($1,$2,$3,'other',$4)", [deleted, cardId, sellerId, userId]);
    expect((await derived(second)).is_operator_removed).toBe(true);
    await pool.query('DELETE FROM offer_card_removals WHERE id=$1', [deleted]);
    expect((await derived(second)).is_operator_removed).toBe(false);
  });

  it('keeps search_groups in step with title_search and hides a removed card from Search at once', async () => {
    const offerId = await addOffer({ title: 'Копченые груши', titleSearch: 'копченые груши' });
    expect((await derived(offerId)).search_groups).toEqual(['груша|NOUN', 'копченый|ADJF']);
    await pool.query("UPDATE offers SET title='Сыр сыра', title_search='сыр сыра' WHERE id=$1", [offerId]);
    expect((await derived(offerId)).search_groups).toEqual(['сыр|NOUN']);
    await pool.query("UPDATE offers SET title='Товар 10', title_search='товар 10' WHERE id=$1", [offerId]);
    expect((await derived(offerId)).search_groups).toEqual([]);
    await pool.query("UPDATE offers SET title='Груша', title_search='груша' WHERE id=$1", [offerId]);

    const cutoff = new Date(Date.now() - 168 * HOUR);
    const found = async (word: string) => (await findOffersByProductOrTitleWords(db, { productIds: [], words: [word] }, cutoff))
      .map((candidate) => candidate.offer.id).filter((id) => id === offerId);
    // another form of the group and a prefix both find it
    expect(await found('груши')).toEqual([offerId]);
    expect(await found('гру')).toEqual([offerId]);
    await pool.query("INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id) VALUES($1,$2,$3,'other',$4)", [randomUUID(), offerId, sellerId, userId]);
    expect(await found('груши')).toEqual([]);
  });

  describe('Nearby in the database', () => {
    const now = new Date();
    const options = { clock: () => now, validityPeriodHours: 168, nearbyRadiusMeters: 5000 };
    const fresh = new Date(now.getTime() - HOUR);
    const ageing = new Date(now.getTime() - 60 * HOUR);

    async function addPoint(point: { latitude: number; longitude: number }, seller = sellerId) {
      const id = randomUUID();
      await pool.query("INSERT INTO locations(id,seller_id,name,type,address_text,latitude,longitude) VALUES($1,$2,'Geo point','shop','Geo address',$3,$4)",
        [id, seller, point.latitude, point.longitude]);
      return id;
    }

    it('rounds like JavaScript: 5000.4 m is in, 5000.6 m is out; ageing Offers come after fresh ones even when closer', async () => {
      const buyer = { latitude: -45, longitude: -110 };
      const ids = {
        fresh3000: await addOffer({ location: await addPoint(northOf(buyer, 3000)), confirmedAt: fresh }),
        fresh4000: await addOffer({ location: await addPoint(offsetPoint(buyer, 4000, 135)), confirmedAt: fresh }),
        boundary: await addOffer({ location: await addPoint(northOf(buyer, 5000.4)), confirmedAt: fresh }),
        outside: await addOffer({ location: await addPoint(northOf(buyer, 5000.6)), confirmedAt: fresh }),
        ageing100: await addOffer({ location: await addPoint(northOf(buyer, 100)), confirmedAt: ageing }),
        ageing200: await addOffer({ location: await addPoint(offsetPoint(buyer, 200, 270)), confirmedAt: ageing }),
      };
      const result = await findNearbyOffers(buyer, db, options);
      expect(result.offers.map(({ id }) => id)).toEqual([ids.fresh3000, ids.fresh4000, ids.boundary, ids.ageing100, ids.ageing200]);
      expect(result.offers.map(({ distanceMeters }) => distanceMeters)).toEqual([3000, 4000, 5000, 100, 200]);
      const serialized = JSON.stringify(result);
      for (const forbidden of ['"geo"', '"latitude"', '"longitude"', '"rank"', '"score"']) expect(serialized).not.toContain(forbidden);
    });

    it(`reads at most ${NEARBY_LIMIT_DEFAULT} Offers: the closest fresh ones, in a deterministic order`, async () => {
      const buyer = { latitude: -45, longitude: -120 };
      const freshIds: string[] = [];
      for (let i = 0; i < 215; i += 1) {
        freshIds.push(await addOffer({ location: await addPoint(offsetPoint(buyer, 20 * i + 10, (i * 37) % 360)), confirmedAt: fresh }));
      }
      for (let i = 0; i < 10; i += 1) await addOffer({ location: await addPoint(offsetPoint(buyer, 3 + i, i * 36)), confirmedAt: ageing });
      const first = await findNearbyOffers(buyer, db, options);
      expect(first.offers).toHaveLength(NEARBY_LIMIT_DEFAULT);
      expect(first.offers.map(({ id }) => id)).toEqual(freshIds.slice(0, NEARBY_LIMIT_DEFAULT));
      const distances = first.offers.map(({ distanceMeters }) => distanceMeters);
      expect(distances).toEqual([...distances].sort((a, b) => a - b));
      const second = await findNearbyOffers(buyer, db, options);
      expect(second.offers.map(({ id }) => id)).toEqual(first.offers.map(({ id }) => id));
    }, 120000);

    it('the SQL raw distance matches the JavaScript Haversine to well under a millimeter all around the buyer', async () => {
      const buyer = { latitude: 43.2636, longitude: 76.9568 };
      const pointSeller = randomUUID();
      created.sellers.push(pointSeller);
      await pool.query('INSERT INTO sellers(id,display_name) VALUES($1,$2)', [pointSeller, 'Parity seller']);
      const points = [] as Array<{ id: string; latitude: number; longitude: number }>;
      for (let i = 0; i < 300; i += 1) {
        const point = offsetPoint(buyer, (i * 7919) % 12_000 + (i % 10) / 10 + 0.05, (i * 53) % 360);
        points.push({ id: await addPoint(point, pointSeller), ...point });
      }
      for (const meters of [5000.4, 5000.6, 0.49, 0.51, 1234.5]) {
        const point = northOf(buyer, meters);
        points.push({ id: await addPoint(point, pointSeller), ...point });
      }
      const rows = await db.select({ id: locations.id, distance: haversineMetersSql(buyer) }).from(locations).where(eq(locations.sellerId, pointSeller));
      const sqlDistance = new Map(rows.map((row) => [row.id, Number(row.distance)]));
      for (const point of points) expect(Math.abs(sqlDistance.get(point.id)! - haversineDistanceMeters(buyer, point)), point.id).toBeLessThan(1e-6);
    }, 120000);

    // A pair where PostgreSQL's libm and V8 round across .5 differently (5001 in SQL, 5000 in JavaScript on PG 18.6).
    const reproBuyer = { latitude: 9.671389999995881, longitude: 13.213699999992969 };
    const reproPoint = { latitude: 9.708358842969655, longitude: 13.23967629790252 };

    async function expectParityWithPureJavaScript(buyer: { latitude: number; longitude: number }, seller: string) {
      const cutoff = new Date(now.getTime() - 168 * HOUR);
      const all = (await findVisibleDiscoveryCandidates(db, cutoff)).filter((candidate) => candidate.offer.seller.id === seller);
      const expected = selectNearbyCandidates(all, buyer, 5000).map((candidate) => candidate.offer.id).sort();
      const actual = (await findNearbyOffers(buyer, db, options)).offers.filter((offer) => offer.seller.id === seller).map(({ id }) => id).sort();
      expect(actual).toEqual(expected);
      return expected;
    }

    it('keeps exactly the Offers the pure JavaScript filter keeps at the .5 m rounding boundary (repro pair and converse)', async () => {
      const reproSeller = randomUUID();
      created.sellers.push(reproSeller);
      await pool.query('INSERT INTO sellers(id,display_name) VALUES($1,$2)', [reproSeller, 'Repro seller']);
      const toPoint = await addOffer({ seller: reproSeller, location: await addPoint(reproPoint, reproSeller), confirmedAt: fresh });
      const toBuyer = await addOffer({ seller: reproSeller, location: await addPoint(reproBuyer, reproSeller), confirmedAt: fresh });
      expect(distanceMetersForRanking(reproBuyer, reproPoint)).toBe(5000);
      // buyer -> point: the point is eligible in JavaScript and must be found
      expect(await expectParityWithPureJavaScript(reproBuyer, reproSeller)).toEqual([toBuyer, toPoint].sort());
      // converse: buyer at the point, the Offer at the former buyer position
      const converse = await expectParityWithPureJavaScript(reproPoint, reproSeller);
      expect(converse).toContain(toBuyer);
      expect(converse.length).toBe(distanceMetersForRanking(reproPoint, reproBuyer) <= 5000 ? 2 : 1);
    });

    it('keeps exactly the pure JavaScript set for 240 points within a millimeter of the 5000.5 m boundary', async () => {
      const ringSeller = randomUUID();
      created.sellers.push(ringSeller);
      await pool.query('INSERT INTO sellers(id,display_name) VALUES($1,$2)', [ringSeller, 'Ring seller']);
      const buyer = { latitude: 9.671389999995881, longitude: 33.213699999992969 };
      for (let i = 0; i < 240; i += 1) {
        await addOffer({ seller: ringSeller, location: await addPoint(offsetPoint(buyer, 5000.5 + ((i % 21) - 10) * 1e-4, i * 1.5), ringSeller), confirmedAt: fresh });
      }
      const kept = await expectParityWithPureJavaScript(buyer, ringSeller);
      expect(kept.length).toBeGreaterThan(0);
      expect(kept.length).toBeLessThan(240);
    }, 120000);

    async function addSellerWithOffers(buyer: { latitude: number; longitude: number }, groups: Array<{ meters: number; count: number; confirmedAt: Date }>) {
      const seller = randomUUID();
      created.sellers.push(seller);
      await pool.query('INSERT INTO sellers(id,display_name) VALUES($1,$2)', [seller, 'Window seller']);
      const byGroup: string[][] = [];
      for (const [index, group] of groups.entries()) {
        const location = await addPoint(northOf(buyer, group.meters), seller);
        const ids = (await pool.query(`INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
          SELECT gen_random_uuid(), $1, $2, 'active', $3, 'Товар ' || $4 || '-' || n, 'товар ' || $4 || '-' || n, gen_random_uuid(), 1000, 'KZT', 'kg'
          FROM generate_series(1, $5) n RETURNING id`, [seller, location, group.confirmedAt, index, group.count])).rows.map((row) => row.id as string);
        byGroup.push(ids);
      }
      return { seller, byGroup };
    }

    // The pure JavaScript Nearby over the whole area (the behavior before the slice), for one Seller.
    async function pureJavaScriptNearby(buyer: { latitude: number; longitude: number }, seller: string, roadMeters?: ReadonlyMap<string, number>) {
      const cutoff = new Date(now.getTime() - 168 * HOUR);
      const all = (await findVisibleDiscoveryCandidates(db, cutoff)).filter((candidate) => candidate.offer.seller.id === seller);
      return rankNearbyOffers(selectNearbyCandidates(all, buyer, 5000), ageingSince(now, readActualityPolicy()), roadMeters)
        .slice(0, NEARBY_LIMIT_DEFAULT).map(({ id }) => id);
    }

    it('orders by the rounded distance in SQL: a newer Offer at 100.4 m beats 232 older ones at 100.1 m (Controller repro A)', async () => {
      const buyer = { latitude: -30, longitude: 150 };
      const { seller, byGroup } = await addSellerWithOffers(buyer, [
        { meters: 100.1, count: 232, confirmedAt: new Date(now.getTime() - 2 * HOUR) },
        { meters: 100.4, count: 1, confirmedAt: fresh },
      ]);
      const result = await findNearbyOffers(buyer, db, options);
      expect(result.offers).toHaveLength(NEARBY_LIMIT_DEFAULT);
      expect(result.offers[0]).toMatchObject({ id: byGroup[1][0], distanceMeters: 100 });
      expect(result.offers.map(({ id }) => id)).toEqual(await pureJavaScriptNearby(buyer, seller));
    }, 120000);

    it('never lets Offers beyond radius + 0.5 m take the window: 232 at 5000.6 m and one ageing at 100 m (Controller repro B)', async () => {
      const buyer = { latitude: -30, longitude: 160 };
      const { byGroup } = await addSellerWithOffers(buyer, [
        { meters: 5000.6, count: 232, confirmedAt: fresh },
        { meters: 100, count: 1, confirmedAt: ageing },
      ]);
      expect((await findNearbyOffers(buyer, db, options)).offers.map(({ id }) => id)).toEqual(byGroup[1]);
    }, 120000);

    it('reads past a window filled by rows JavaScript rejects: 232 at 5000.500005 m and one ageing at 100 m', async () => {
      const buyer = { latitude: -30, longitude: 170 };
      const raw = haversineDistanceMeters(buyer, northOf(buyer, 5000.500005));
      expect(raw).toBeGreaterThan(5000.5);
      expect(raw).toBeLessThan(5000.5 + 1e-5);
      const { byGroup } = await addSellerWithOffers(buyer, [
        { meters: 5000.500005, count: 232, confirmedAt: fresh },
        { meters: 100, count: 1, confirmedAt: ageing },
      ]);
      expect((await findNearbyOffers(buyer, db, options)).offers.map(({ id }) => id)).toEqual(byGroup[1]);
    }, 120000);

    it('lists at most maxCount + 1 points inside the radius, even when one page holds more', async () => {
      const buyer = { latitude: -35, longitude: 100 };
      await addSellerWithOffers(buyer, [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((meters) => ({ meters, count: 1, confirmedAt: fresh })));
      const cutoff = new Date(now.getTime() - 168 * HOUR);
      const area = { buyerLocation: buyer, radiusMeters: 5000, ageingSince: ageingSince(now, readActualityPolicy()) };
      const capped = await findNearbyAreaLocations(db, cutoff, area, 6);
      expect(capped).toHaveLength(7);
      expect(capped.map(({ point }) => Math.round(haversineDistanceMeters(buyer, point)))).toEqual([100, 200, 300, 400, 500, 600, 700]);
      expect(await findNearbyAreaLocations(db, cutoff, area, 2)).toHaveLength(3);
      expect(await findNearbyAreaLocations(db, cutoff, area, 20)).toHaveLength(10);
    });

    describe('road distances over a capped window (S-ROAD-DISTANCE)', () => {
      let server: ReturnType<typeof createServer>;
      const requests: string[] = [];
      // the road meters of the stub: by default farther in a straight line = shorter by road (reverses the straight order)
      let roadMode: 'reverse' | 'straight' = 'reverse';
      // a test may hold the OSRM answer until it has changed the data
      let gate: Promise<void> | null = null;
      const roadOf = (buyer: { latitude: number; longitude: number }, point: { latitude: number; longitude: number }) =>
        roadMode === 'reverse'
          ? Math.round(20_000 - 10 * haversineDistanceMeters(buyer, point))
          : Math.round(2 * haversineDistanceMeters(buyer, point));

      beforeAll(async () => {
        server = createServer(async (request, response) => {
          requests.push(request.url ?? '');
          if (gate) await gate;
          const url = new URL(request.url ?? '/', 'http://stub');
          const points = decodeURIComponent(url.pathname.replace('/table/v1/driving/', '')).split(';').map((pair) => {
            const [longitude, latitude] = pair.split(',').map(Number);
            return { latitude, longitude };
          });
          const [origin, ...destinations] = points;
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({
            code: 'Ok',
            distances: [destinations.map((point) => roadOf(origin, point))],
            sources: [{ distance: 0 }],
            destinations: destinations.map(() => ({ distance: 0 })),
          }));
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        vi.stubEnv('ROAD_DISTANCE_ENABLED', '1');
        vi.stubEnv('OSRM_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
        vi.stubEnv('OSRM_GRAPH_VERSION', 'perf-search-geo-test');
        vi.stubEnv('OSRM_MAX_DESTINATIONS', '6');
        vi.stubEnv('OSRM_TIMEOUT_MS', '2000');
        vi.resetModules();
      });
      afterAll(async () => {
        vi.unstubAllEnvs();
        vi.resetModules();
        await new Promise((resolve) => server.close(resolve));
      });
      const roadNearby = async () => (await import('../../src/modules/discovery/application/find-nearby-offers')).findNearbyOffers;

      it('falls back to straight distances when the area has more points than the destination limit (7 > 6)', async () => {
        const buyer = { latitude: -30, longitude: 140 };
        const { seller, byGroup } = await addSellerWithOffers(buyer, [
          { meters: 100, count: 232, confirmedAt: fresh },
          ...[200, 300, 400, 500, 600, 700].map((meters) => ({ meters, count: 1, confirmedAt: fresh })),
        ]);
        requests.length = 0;
        const result = await (await roadNearby())(buyer, db, options);
        expect(result.distanceBasis).toBeUndefined();
        expect(requests).toEqual([]);
        expect(result.offers.every((offer) => offer.roadDistanceMeters === undefined)).toBe(true);
        expect(result.offers.map(({ id }) => id)).toEqual(await pureJavaScriptNearby(buyer, seller));
        expect(result.offers).toHaveLength(NEARBY_LIMIT_DEFAULT);
        expect(byGroup.slice(1).flat().some((id) => result.offers.some((offer) => offer.id === id))).toBe(false);
      }, 120000);

      it('asks for every point of the area and ranks the whole area by road, as before the slice', async () => {
        const buyer = { latitude: -30, longitude: 130 };
        const { seller, byGroup } = await addSellerWithOffers(buyer, [
          { meters: 100, count: 232, confirmedAt: fresh },
          { meters: 300, count: 1, confirmedAt: new Date(now.getTime() - 2 * HOUR) },
        ]);
        requests.length = 0;
        const result = await (await roadNearby())(buyer, db, options);
        expect(result.distanceBasis).toBe('road');
        expect(requests).toHaveLength(1);
        // origin and both points of the area
        expect(decodeURIComponent(new URL(requests[0], 'http://stub').pathname).split(';')).toHaveLength(3);
        const points = new Map((await pool.query('SELECT id, latitude, longitude FROM locations WHERE seller_id = $1', [seller])).rows
          .map((row) => [row.id as string, roadOf(buyer, { latitude: row.latitude, longitude: row.longitude })]));
        // the single Offer at 300 m is the 233rd by straight distance but the first by road
        expect(result.offers[0].id).toBe(byGroup[1][0]);
        expect(result.offers.map(({ id }) => id)).toEqual(await pureJavaScriptNearby(buyer, seller, points));
      }, 120000);

      it('drops stale road meters when a routed point leaves the radius while OSRM answers: straight, nothing suppressed', async () => {
        const buyer = { latitude: -30, longitude: 120 };
        const { seller, byGroup } = await addSellerWithOffers(buyer, [
          { meters: 100, count: 232, confirmedAt: fresh },
          { meters: 300, count: 1, confirmedAt: new Date(now.getTime() - 2 * HOUR) },
        ]);
        const [moving] = (await pool.query('SELECT location_id FROM offers WHERE id = $1', [byGroup[0][0]])).rows.map((row) => row.location_id as string);
        roadMode = 'straight';
        let release!: () => void;
        gate = new Promise<void>((resolve) => { release = resolve; });
        requests.length = 0;
        try {
          const pending = (await roadNearby())(buyer, db, options);
          for (let attempt = 0; requests.length === 0; attempt += 1) {
            if (attempt > 200) throw new Error('OSRM was never asked');
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          // point #1 (the first by road, 232 Offers) moves out of the radius while the routing request is in flight
          const outside = northOf(buyer, 6000);
          await pool.query('UPDATE locations SET latitude = $2, longitude = $3 WHERE id = $1', [moving, outside.latitude, outside.longitude]);
          release();
          const result = await pending;
          expect(result.distanceBasis).toBeUndefined();
          expect(result.offers.every((offer) => offer.roadDistanceMeters === undefined)).toBe(true);
          expect(result.offers.map(({ id }) => id)).toEqual(byGroup[1]);
          expect(result.offers.map(({ id }) => id)).toEqual(await pureJavaScriptNearby(buyer, seller));
        } finally {
          gate = null;
          roadMode = 'reverse';
          release?.();
        }
      }, 120000);

      it('keeps the road order when nothing moved while OSRM answered (held answer)', async () => {
        const buyer = { latitude: -30, longitude: 110 };
        const { seller, byGroup } = await addSellerWithOffers(buyer, [
          { meters: 100, count: 232, confirmedAt: fresh },
          { meters: 300, count: 1, confirmedAt: new Date(now.getTime() - 2 * HOUR) },
        ]);
        let release!: () => void;
        gate = new Promise<void>((resolve) => { release = resolve; });
        requests.length = 0;
        try {
          const pending = (await roadNearby())(buyer, db, options);
          for (let attempt = 0; requests.length === 0; attempt += 1) {
            if (attempt > 200) throw new Error('OSRM was never asked');
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          release();
          const result = await pending;
          expect(result.distanceBasis).toBe('road');
          expect(result.offers[0].id).toBe(byGroup[1][0]);
          const points = new Map((await pool.query('SELECT id, latitude, longitude FROM locations WHERE seller_id = $1', [seller])).rows
            .map((row) => [row.id as string, roadOf(buyer, { latitude: row.latitude, longitude: row.longitude })]));
          expect(result.offers.map(({ id }) => id)).toEqual(await pureJavaScriptNearby(buyer, seller, points));
        } finally {
          gate = null;
          release?.();
        }
      }, 120000);
    });

    it('accepts a radius beyond the int4 range (2147483648 m) and still returns at most the limit', async () => {
      const result = await findNearbyOffers({ latitude: -45, longitude: -120 }, db, { ...options, nearbyRadiusMeters: 2_147_483_648 });
      expect(result.offers.length).toBeGreaterThan(0);
      expect(result.offers.length).toBeLessThanOrEqual(NEARBY_LIMIT_DEFAULT);
    });
  });

  describe('concurrent writers (two connections, Read Committed)', () => {
    async function waitUntilBlocked(pid: number) {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const row = (await pool.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1", [pid])).rows[0];
        if (row?.wait_event_type === 'Lock') return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`connection ${pid} never waited for a lock`);
    }
    async function twoClients() {
      const a = await pool.connect();
      const b = await pool.connect();
      const pidOf = async (client: typeof a) => Number((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      return { a, b, pidA: await pidOf(a), pidB: await pidOf(b) };
    }

    it('an Offer INSERT and a removal INSERT of the same card never commit an unremoved Offer, in either order', async () => {
      for (const offerFirst of [true, false]) {
        const cardId = randomUUID();
        const offerId = randomUUID();
        const { a, b, pidA, pidB } = await twoClients();
        try {
          const insertOffer = () => a.query(
            `INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
             VALUES($1,$2,$3,'active',now(),'Товар','товар',$4,1000,'KZT','kg')`, [offerId, sellerId, locationId, cardId]);
          const insertRemoval = () => b.query("INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id) VALUES($1,$2,$3,'other',$4)",
            [randomUUID(), cardId, sellerId, userId]);
          await a.query('BEGIN');
          await b.query('BEGIN');
          if (offerFirst) {
            await insertOffer();
            const pending = insertRemoval();
            await waitUntilBlocked(pidB);
            await a.query('COMMIT');
            await pending;
            await b.query('COMMIT');
          } else {
            await insertRemoval();
            const pending = insertOffer();
            await waitUntilBlocked(pidA);
            await b.query('COMMIT');
            await pending;
            await a.query('COMMIT');
          }
        } finally {
          // a failed step must not hand an open transaction back to the pool
          await a.query('ROLLBACK').catch(() => undefined);
          await b.query('ROLLBACK').catch(() => undefined);
          a.release();
          b.release();
        }
        expect((await derived(offerId)).is_operator_removed, offerFirst ? 'offer first' : 'removal first').toBe(true);
      }
    });

    it('an Offer written while syncWordFormGroups runs never keeps stale search_groups', async () => {
      const dictionary = getWordFormDictionary();
      const reduced = { ...dictionary, entries: () => dictionary.entries().filter(([form]) => form !== 'сыр') };
      await syncWordFormGroups(pool, reduced);
      const offerId = randomUUID();
      const { a } = await twoClients().then(async (clients) => { clients.b.release(); return clients; });
      let sync: Promise<unknown> | undefined;
      try {
        await a.query('BEGIN');
        await a.query(
          `INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
           VALUES($1,$2,$3,'active',now(),'Сыр','сыр',$1,1000,'KZT','kg')`, [offerId, sellerId, locationId]);
        // the Offer read the reduced lookup: no group yet
        expect((await a.query('SELECT search_groups FROM offers WHERE id=$1', [offerId])).rows[0].search_groups).toEqual([]);
        sync = syncWordFormGroups(pool);
        // the sync waits for the in-flight Offer writer instead of refreshing around it
        for (let attempt = 0; ; attempt += 1) {
          const waiting = (await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE 'LOCK TABLE offers%'")).rows[0].n;
          if (waiting > 0) break;
          if (attempt > 100) throw new Error('sync never waited for the Offer writer');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await a.query('COMMIT');
        await sync;
      } finally {
        await a.query('ROLLBACK').catch(() => undefined);
        a.release();
        await sync?.catch(() => undefined);
        await syncWordFormGroups(pool);
      }
      expect((await derived(offerId)).search_groups).toEqual(['сыр|NOUN']);
    });
  });

  describe('word-form sync against Seller confirmation (two connections)', () => {
    const reducedDictionary = () => {
      const dictionary = getWordFormDictionary();
      return { ...dictionary, entries: () => dictionary.entries().filter(([form]) => form !== 'сыр') };
    };
    async function lockWaiter(...patterns: string[]) {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        const row = (await pool.query("SELECT pid, query FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE ANY($1::text[])", [patterns])).rows[0];
        if (row) return String(row.query);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`nothing waited on ${patterns.join(' / ')}`);
    }
    const within = <T,>(promise: Promise<T>, ms: number) => Promise.race([
      promise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`blocked for ${ms} ms`)), ms)),
    ]);

    it('a confirmation holding SELECT ... FOR UPDATE and then updating the Offer never deadlocks with the sync (40P01)', async () => {
      await syncWordFormGroups(pool, reducedDictionary());
      const offerId = await addOffer({ title: 'Сыр', titleSearch: 'сыр' });
      expect((await derived(offerId)).search_groups).toEqual([]);
      const a = await pool.connect();
      let sync: Promise<unknown> | undefined;
      try {
        await a.query('BEGIN');
        // as confirm-seller-change-set / offers.repository: lock the Offer row first
        await a.query('SELECT id FROM offers WHERE id = $1 FOR UPDATE', [offerId]);
        sync = syncWordFormGroups(pool);
        // the sync waits before it can touch the row (on its table lock), not on the row with the table lock held
        expect(await lockWaiter('LOCK TABLE offers%', 'UPDATE offers SET search_groups%')).toMatch(/^LOCK TABLE offers/);
        // a plain buyer read is not blocked by the waiting sync
        expect((await within(pool.query('SELECT count(*)::int AS n FROM offers WHERE id = $1', [offerId]), 3000)).rows[0].n).toBe(1);
        await within(a.query("UPDATE offers SET last_confirmed_at = now(), title = 'Сыр', title_search = 'сыр' WHERE id = $1", [offerId]), 3000);
        await a.query('COMMIT');
        await sync;
      } finally {
        await a.query('ROLLBACK').catch(() => undefined);
        a.release();
        const failure = await sync?.then(() => undefined, (error: unknown) => error);
        await syncWordFormGroups(pool);
        expect(failure).toBeUndefined();
      }
      expect((await derived(offerId)).search_groups).toEqual(['сыр|NOUN']);
    });

    it('buyer reads of offers go on while the sync holds its EXCLUSIVE lock', async () => {
      await syncWordFormGroups(pool, reducedDictionary());
      const offerId = await addOffer({ title: 'Сыр', titleSearch: 'сыр' });
      const holder = await pool.connect();
      let sync: Promise<unknown> | undefined;
      try {
        // a row lock on the lookup keeps the sync between its two table locks: offers EXCLUSIVE is held
        await holder.query('BEGIN');
        await holder.query('SELECT form FROM word_form_groups LIMIT 1 FOR UPDATE');
        sync = syncWordFormGroups(pool);
        await lockWaiter('LOCK TABLE word_form_groups%');
        const held = (await pool.query("SELECT count(*)::int AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE c.relname = 'offers' AND l.mode = 'ExclusiveLock' AND l.granted")).rows[0].n;
        expect(held).toBe(1);
        expect((await within(pool.query('SELECT count(*)::int AS n FROM offers WHERE id = $1', [offerId]), 3000)).rows[0].n).toBe(1);
        const cutoff = new Date(Date.now() - 168 * HOUR);
        const found = await within(findOffersByProductOrTitleWords(db, { productIds: [], words: ['сыр'] }, cutoff), 3000);
        expect(found.map((candidate) => candidate.offer.id)).toContain(offerId);
        await holder.query('COMMIT');
        await sync;
      } finally {
        await holder.query('ROLLBACK').catch(() => undefined);
        holder.release();
        await sync?.catch(() => undefined);
        await syncWordFormGroups(pool);
      }
      expect((await derived(offerId)).search_groups).toEqual(['сыр|NOUN']);
    });
  });

  describe('index use at scale (EXPLAIN)', () => {
    const scaleSeller = randomUUID();
    const productId = randomUUID();
    const center = { latitude: 10.5, longitude: 10.5 };
    const captured: Array<{ query: string; params: unknown[] }> = [];
    let loggingDb: Database;

    beforeAll(async () => {
      created.sellers.push(scaleSeller);
      created.products.push(productId);
      await pool.query('INSERT INTO sellers(id,display_name) VALUES($1,$2)', [scaleSeller, 'Scale seller']);
      await pool.query("INSERT INTO products(id,name) VALUES($1,'Perf scale product')", [productId]);
      // 256 points on a 16 x 16 grid about 1 degree wide around the center; 12 Offers per point (3,072 Offers)
      await pool.query(`INSERT INTO locations(id,seller_id,name,type,address_text,latitude,longitude)
        SELECT gen_random_uuid(), $1, 'Scale point ' || i || '-' || j, 'shop', 'Scale address', $2::float8 - 0.48 + i * 0.064, $3::float8 - 0.48 + j * 0.064
        FROM generate_series(0, 15) i, generate_series(0, 15) j`, [scaleSeller, center.latitude, center.longitude]);
      await pool.query(`INSERT INTO offers(id,product_id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
        SELECT gen_random_uuid(), CASE WHEN n % 300 = 0 THEN $2::uuid END, $1, l.id, 'active', now() - (n % 50) * interval '1 hour',
               t, t, gen_random_uuid(), 1000, 'KZT', 'kg'
        FROM (SELECT id, row_number() OVER (ORDER BY id) AS r FROM locations WHERE seller_id = $1) l,
             generate_series(1, 12) k,
             LATERAL (SELECT (l.r * 12 + k)::int AS n) num,
             LATERAL (SELECT CASE WHEN n % 200 = 0 THEN 'копченые груши' ELSE 'партия' || n || ' лот' || (n % 97) END AS t) title`,
      [scaleSeller, productId]);
      // fresh statistics and no dead index entries left by earlier test files
      await pool.query('VACUUM ANALYZE offers');
      await pool.query('VACUUM ANALYZE locations');
      loggingDb = drizzle({ client: pool, schema, logger: { logQuery: (query, params) => captured.push({ query, params }) } }) as unknown as Database;
    }, 120000);

    type PlanNode = { 'Node Type': string; 'Index Name'?: string; 'Relation Name'?: string; Plans?: PlanNode[] };
    function nodes(plan: PlanNode): PlanNode[] {
      return [plan, ...(plan.Plans ?? []).flatMap(nodes)];
    }
    async function planOf(run: () => Promise<unknown>, marker: RegExp) {
      captured.length = 0;
      await run();
      const main = captured.find(({ query }) => marker.test(query));
      expect(main, 'the main query was captured').toBeDefined();
      const explained = await pool.query(`EXPLAIN (FORMAT JSON) ${main!.query}`, main!.params);
      const plan = (explained.rows[0]['QUERY PLAN'] as Array<{ Plan: PlanNode }>)[0]!.Plan;
      const all = nodes(plan);
      return {
        top: plan,
        indexes: new Set(all.map((node) => node['Index Name']).filter(Boolean)),
        seqScans: all.filter((node) => node['Node Type'] === 'Seq Scan').map((node) => node['Relation Name']),
      };
    }
    const cutoff = () => new Date(Date.now() - 168 * HOUR);
    const searchMarker = /from "offers"/u;

    it('Search by catalog product reads offers_product_visible_idx', async () => {
      const plan = await planOf(() => findOffersByProductOrTitleWords(loggingDb, { productIds: [productId], words: [] }, cutoff()), searchMarker);
      expect(plan.indexes).toContain('offers_product_visible_idx');
      expect(plan.seqScans).not.toContain('offers');
    });

    it('Search by a prefix reads the pg_trgm index; by a word form also the search_groups GIN index', async () => {
      const prefix = await planOf(() => findOffersByProductOrTitleWords(loggingDb, { productIds: [], words: ['копч'] }, cutoff()), searchMarker);
      expect(prefix.indexes).toContain('offers_title_search_trgm_idx');
      expect(prefix.seqScans).not.toContain('offers');
      const form = await planOf(() => findOffersByProductOrTitleWords(loggingDb, { productIds: [], words: ['груша'] }, cutoff()), searchMarker);
      expect(form.indexes).toContain('offers_title_search_trgm_idx');
      expect(form.indexes).toContain('offers_search_groups_gin_idx');
      expect(form.seqScans).not.toContain('offers');
    });

    it('Nearby reads the location box and the visible Offers of those points through indexes, under a Limit', async () => {
      const plan = await planOf(() => findNearbyOffers(center, loggingDb, { validityPeriodHours: 168, nearbyRadiusMeters: 5000 }), /from "offers"/u);
      expect(plan.top['Node Type']).toBe('Limit');
      expect(plan.indexes).toContain('locations_lat_lng_idx');
      // the Offers of the points in the box come through a partial visible index keyed by the point
      expect(['offers_location_visible_idx', 'offers_seller_visible_idx'].some((name) => plan.indexes.has(name)), [...plan.indexes].join(', ')).toBe(true);
      expect(plan.seqScans).not.toContain('offers');
      expect(plan.seqScans).not.toContain('locations');
    });
  });
});
