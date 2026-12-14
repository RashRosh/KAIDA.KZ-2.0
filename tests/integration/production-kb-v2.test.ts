import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import { seedDatabase, seedIds } from '../../src/db/seed';
import { resolveProduct } from '../../src/modules/catalog/application/resolve-product';
import { suggestCatalogProducts } from '../../src/modules/catalog/application/suggest-products';
import { importProductionKbPackage, loadProductionKbPackage, ProductionKbImportError } from '../../src/modules/catalog/kb-import/production-kb-importer';
import { PRODUCTION_KB_PACKAGE_CURRENT, PRODUCTION_KB_PACKAGE_V1, PRODUCTION_KB_PACKAGE_V2 } from '../../src/modules/catalog/kb-import/package-metadata';
import { offerTitleSearchText } from '../../src/modules/offers/title/offer-title';
import { searchOffers } from '../../src/modules/search/application/search-offers';
import { syncWordFormGroups } from '../../src/modules/search/word-forms/sync-word-form-groups';
import { productionKbMatches, readProductionKbState } from '../../ops/deployment/production-kb-state';
import { checkDbState } from '../../ops/local-bootstrap/db-state';
import { withMigrationTestDatabase } from './migration-test-database';

// production-kb-v2 (docs/slices/production-kb-v2/SLICE_CONTRACT.md): clean install of Production KB v2, the direct v1 → v2
// upgrade on a database with Offers, idempotency, atomic rejection of a corrupted package and the Search/suggestion smoke.
const v1Dir = join(process.cwd(), 'src/modules/catalog/kb-package/v1');
const v2Dir = join(process.cwd(), 'src/modules/catalog/kb-package/v2');

// the six v1 KK collisions/errors fixed by v2 and the four recategorized Products (HANDOFF §3, §4)
const KK_FIXED = ['KAIDA-P0132', 'KAIDA-P0275', 'KAIDA-P0741', 'KAIDA-P0755', 'KAIDA-P0189', 'KAIDA-P0449'];
const RECATEGORIZED: Record<string, string> = {
  'KAIDA-P0333': 'TRADITIONAL',
  'KAIDA-P0334': 'TRADITIONAL',
  'KAIDA-P0335': 'TRADITIONAL',
  'KAIDA-P0559': 'BREAD',
};

async function withKbV2Database<T>(suffix: string, run: (pool: Pool, db: Database) => Promise<T>, options: { seed: boolean } = { seed: true }) {
  return await withMigrationTestDatabase({ name: `kaida_production_kb_v2_${suffix}_test`, maxConnections: 8 }, async (pool, db) => {
    await migrate(db, { migrationsFolder: './drizzle/migrations' });
    const typedDb = db as Database;
    if (options.seed) await seedDatabase(typedDb, new Date('2026-10-05T00:00:00Z'));
    return await run(pool, typedDb);
  });
}

async function installedAt(pool: Pool) {
  return (await pool.query<{ installed_at: string }>("SELECT installed_at::text AS installed_at FROM kb_package_install")).rows.map((row) => row.installed_at);
}

// Every persistent Catalog row the importer owns or touches, with runtime UUIDs, in a deterministic order.
async function catalogState(pool: Pool) {
  const query = async (text: string) => (await pool.query(text)).rows;
  return {
    products: await query('SELECT id, name, kb_product_id FROM products ORDER BY id'),
    localized: await query('SELECT product_id, locale, name FROM product_localized_names ORDER BY product_id, locale'),
    aliases: await query('SELECT id, product_id, name, locale, kb_alias_id FROM product_aliases ORDER BY id'),
    categories: await query('SELECT code, label_ru, label_kk FROM product_categories ORDER BY code'),
    links: await query('SELECT product_id, category_code FROM product_category_links ORDER BY product_id'),
    install: await query(`SELECT package_name, package_version, package_schema_version, source_checkpoint_tag, source_commit_sha,
      manifest_sha256, products_count, aliases_count, categories_count FROM kb_package_install`),
    offers: await query('SELECT id, product_id FROM offers ORDER BY id'),
  };
}

async function runtimeIdOf(pool: Pool, kbProductId: string) {
  const rows = (await pool.query<{ id: string }>('SELECT id FROM products WHERE kb_product_id = $1', [kbProductId])).rows;
  expect(rows, kbProductId).toHaveLength(1);
  return rows[0]!.id;
}

async function insertOffer(pool: Pool, productId: string | null, title: string) {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO offers (id, product_id, seller_id, location_id, title, title_search, card_id, price_amount, price_currency, price_unit_code, status, last_confirmed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $1, '2500.00', 'KZT', 'kg', 'active', now())`,
    [id, productId, seedIds.seller, seedIds.location, title, offerTitleSearchText(title)],
  );
  return id;
}

async function copyPackage(from: string) {
  const dir = join(tmpdir(), `kaida-kb-v2-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  for (const file of ['products.csv', 'aliases.csv', 'categories.csv', 'CONTRACT.md', 'manifest.json']) await copyFile(join(from, file), join(dir, file));
  return dir;
}

describe('Production KB v2 package', () => {
  it('is the default package and passes pinned validation with exact counts', async () => {
    const loaded = await loadProductionKbPackage();
    expect(loaded.manifest.package_name).toBe('kaida-kb-v2');
    expect(loaded.products).toHaveLength(985);
    expect(loaded.aliases).toHaveLength(985);
    expect(loaded.categories).toHaveLength(44);
    expect(PRODUCTION_KB_PACKAGE_V2).toMatchObject({
      packageName: 'kaida-kb-v2',
      packageVersion: 'v2',
      packageSchemaVersion: 1,
      sourceCheckpointTag: 'v0.1.0-kb-foundation',
      sourceCommitSha: '25a27637d3c131c6ab22f855e7d0d872745ea6e9',
      manifestSha256: '6778b6420b978a08f227f9212fff1637b65608f90d10d0e8035c1aab6c96c97e',
      counts: { products: 985, aliases: 985, categories: 44 },
    });
    // the v1 package stays a valid, separately pinned package (upgrade fixture)
    expect((await loadProductionKbPackage(v1Dir)).products).toHaveLength(682);
  });

  it('rejects a package whose pinned metadata does not match its directory', async () => {
    await expect(loadProductionKbPackage(v1Dir, PRODUCTION_KB_PACKAGE_V2)).rejects.toThrow(/manifest SHA mismatch/);
    await expect(loadProductionKbPackage(v2Dir, PRODUCTION_KB_PACKAGE_V1)).rejects.toThrow(/manifest SHA mismatch/);
  });
});

describe('Production KB v2 import', () => {
  it('installs v2 into a seeded database and a repeat run is an idempotent no-op', async () => {
    await withKbV2Database('clean', async (pool, db) => {
      const offersBefore = (await pool.query('SELECT id, product_id FROM offers ORDER BY id')).rows;
      expect(await importProductionKbPackage(db)).toMatchObject({ products: 985, aliases: 985, categories: 44 });

      expect(Number((await pool.query('SELECT count(*) FROM products WHERE kb_product_id IS NOT NULL')).rows[0].count)).toBe(985);
      expect(Number((await pool.query('SELECT count(*) FROM product_aliases WHERE kb_alias_id IS NOT NULL')).rows[0].count)).toBe(985);
      expect(Number((await pool.query('SELECT count(*) FROM product_categories')).rows[0].count)).toBe(44);
      expect(Number((await pool.query('SELECT count(*) FROM product_category_links')).rows[0].count)).toBe(985);
      expect((await catalogState(pool)).install).toEqual([{
        package_name: 'kaida-kb-v2',
        package_version: 'v2',
        package_schema_version: 1,
        source_checkpoint_tag: 'v0.1.0-kb-foundation',
        source_commit_sha: '25a27637d3c131c6ab22f855e7d0d872745ea6e9',
        manifest_sha256: '6778b6420b978a08f227f9212fff1637b65608f90d10d0e8035c1aab6c96c97e',
        products_count: 985,
        aliases_count: 985,
        categories_count: 44,
      }]);
      // seed Products are adopted, their Offers keep the same Product UUIDs
      expect(await runtimeIdOf(pool, 'KAIDA-P0031')).toBe(seedIds.lambProduct);
      expect(await runtimeIdOf(pool, 'KAIDA-P0001')).toBe(seedIds.beefProduct);
      expect((await pool.query('SELECT id, product_id FROM offers ORDER BY id')).rows).toEqual(offersBefore);

      const first = await catalogState(pool);
      const firstInstalledAt = await installedAt(pool);
      expect(firstInstalledAt).toHaveLength(1);
      expect(await importProductionKbPackage(db)).toMatchObject({ products: 985, aliases: 985, categories: 44, adoptedProducts: 0, createdProducts: 0 });
      expect(await catalogState(pool)).toEqual(first);
      // a repeat import is a provenance no-op too: the install record, installed_at included, is untouched
      expect(await installedAt(pool)).toEqual(firstInstalledAt);
    });
  }, 120000);

  it('upgrades a v1 database with Offers to v2 in place: same UUIDs and Offer links, fixed KK names, moved categories', async () => {
    await withKbV2Database('upgrade', async (pool, db) => {
      expect(await importProductionKbPackage(db, v1Dir)).toMatchObject({ products: 682, aliases: 210, categories: 35 });
      const offerIds = new Map<string, string>();
      for (const kbId of [...KK_FIXED, ...Object.keys(RECATEGORIZED)]) {
        offerIds.set(kbId, await insertOffer(pool, await runtimeIdOf(pool, kbId), `Offer ${kbId}`));
      }
      const v1Products = (await pool.query<{ id: string; kb_product_id: string }>('SELECT id, kb_product_id FROM products WHERE kb_product_id IS NOT NULL ORDER BY kb_product_id')).rows;
      const offersBefore = (await pool.query('SELECT id, product_id FROM offers ORDER BY id')).rows;
      const v1Aliases = (await pool.query('SELECT id, product_id, kb_alias_id FROM product_aliases WHERE kb_alias_id IS NOT NULL ORDER BY kb_alias_id')).rows;

      expect(await importProductionKbPackage(db)).toMatchObject({ products: 985, aliases: 985, categories: 44, adoptedProducts: 0, createdProducts: 303 });

      // every v1 runtime UUID, every v1 KB alias row and every Offer → Product reference is unchanged
      for (const row of v1Products) expect(await runtimeIdOf(pool, row.kb_product_id)).toBe(row.id);
      expect((await pool.query('SELECT id, product_id, kb_alias_id FROM product_aliases WHERE kb_alias_id IN (SELECT kb_alias_id FROM product_aliases WHERE kb_alias_id <= $1) ORDER BY kb_alias_id', ['A-00230'])).rows).toEqual(v1Aliases);
      expect((await pool.query('SELECT id, product_id FROM offers ORDER BY id')).rows).toEqual(offersBefore);
      for (const [kbId, offerId] of offerIds) {
        expect((await pool.query('SELECT product_id FROM offers WHERE id = $1', [offerId])).rows[0].product_id, kbId).toBe(await runtimeIdOf(pool, kbId));
      }

      // the KK collisions of v1 resolve unambiguously to the right Products
      const resolvesTo = async (term: string, kbId: string) => {
        const resolution = await resolveProduct(db, term);
        expect(resolution, term).toEqual({ status: 'resolved', product: expect.objectContaining({ id: await runtimeIdOf(pool, kbId) }) });
      };
      await resolvesTo('Қаймақ', 'KAIDA-P0276');
      await resolvesTo('Сметана', 'KAIDA-P0275');
      await resolvesTo('Нәлім', 'KAIDA-P0993');
      await resolvesTo('Құрма', 'KAIDA-P0600');
      await resolvesTo('Сүзбе', 'KAIDA-P0277');
      await resolvesTo('Қой сирағы', 'KAIDA-P0042');
      await resolvesTo('Үй қаймағы', 'KAIDA-P1097');
      await resolvesTo('Қой аяғы', 'KAIDA-P0132');
      await resolvesTo('Қатық сүзбе', 'KAIDA-P0741');
      await resolvesTo('Үй сметанасы', 'KAIDA-P0755');
      await resolvesTo('Хурма', 'KAIDA-P0449');
      await resolvesTo('Кизил', 'KAIDA-P0502');
      // a corrected v1 package name is replaced, not kept as an alias of the same Product
      for (const stale of ['Қызыл', 'Нәлім сүбесі', 'Нәлім бауыры']) expect(await resolveProduct(db, stale), stale).toEqual({ status: 'not_found' });
      expect(Number((await pool.query('SELECT count(*) FROM product_aliases WHERE kb_alias_id IS NULL AND product_id = ANY($1)',
        [await Promise.all(KK_FIXED.map((kbId) => runtimeIdOf(pool, kbId)))])).rows[0].count)).toBe(0);
      expect((await pool.query(`SELECT locale, name FROM product_localized_names WHERE product_id = $1 ORDER BY locale`, [await runtimeIdOf(pool, 'KAIDA-P0132')])).rows)
        .toEqual([{ locale: 'kk', name: 'Қой аяғы' }, { locale: 'ru', name: 'Бараньи ноги' }]);

      // exactly one category link per moved Product, pointing to its new category
      for (const [kbId, category] of Object.entries(RECATEGORIZED)) {
        expect((await pool.query('SELECT category_code FROM product_category_links WHERE product_id = $1', [await runtimeIdOf(pool, kbId)])).rows, kbId)
          .toEqual([{ category_code: category }]);
      }
      expect(Number((await pool.query('SELECT count(*) FROM product_category_links')).rows[0].count)).toBe(985);

      const upgraded = await catalogState(pool);
      expect(upgraded.install).toEqual([expect.objectContaining({
        package_name: 'kaida-kb-v2', package_version: 'v2', manifest_sha256: PRODUCTION_KB_PACKAGE_V2.manifestSha256,
        products_count: 985, aliases_count: 985, categories_count: 44,
      })]);
      const upgradedInstalledAt = await installedAt(pool);
      expect(await importProductionKbPackage(db)).toMatchObject({ adoptedProducts: 0, createdProducts: 0 });
      expect(await catalogState(pool)).toEqual(upgraded);
      expect(await installedAt(pool)).toEqual(upgradedInstalledAt);
    });
  }, 180000);

  it('refuses v2 atomically when an operator-created Product already owns an incoming KK name', async () => {
    await withKbV2Database('operator_kk', async (pool, db) => {
      await importProductionKbPackage(db, v1Dir);
      // an operator-created Product (no KB ID) whose KK name is the v2 canonical KK name of the new KAIDA-P0802 «Пельмени с курицей»
      const operatorProduct = '90000000-0000-4000-8000-000000000802';
      await pool.query('INSERT INTO products (id, name) VALUES ($1, $2)', [operatorProduct, 'Пельмени куриные домашние']);
      await pool.query(`INSERT INTO product_localized_names (product_id, locale, name) VALUES ($1, 'ru', 'Пельмени куриные домашние'), ($1, 'kk', 'Тауық етімен тұшпара')`, [operatorProduct]);
      const operatorOffer = await insertOffer(pool, operatorProduct, 'Пельмени куриные домашние');
      const before = await catalogState(pool);
      const beforeInstalledAt = await installedAt(pool);

      const refused = importProductionKbPackage(db);
      await expect(refused).rejects.toBeInstanceOf(ProductionKbImportError);
      await expect(importProductionKbPackage(db)).rejects.toThrow(/KAIDA-P0802 KK name conflicts with another Product: Тауық етімен тұшпара/);

      // nothing of v2 is written: the v1 install, the operator Product, its Offer and every Catalog row are unchanged
      expect(await catalogState(pool)).toEqual(before);
      expect(await installedAt(pool)).toEqual(beforeInstalledAt);
      expect((await pool.query('SELECT count(*) FROM products WHERE kb_product_id = $1', ['KAIDA-P0802'])).rows[0].count).toBe('0');
      expect(await resolveProduct(db, 'Тауық етімен тұшпара')).toEqual({ status: 'resolved', product: expect.objectContaining({ id: operatorProduct }) });
      expect((await pool.query('SELECT product_id FROM offers WHERE id = $1', [operatorOffer])).rows[0].product_id).toBe(operatorProduct);
    });
  }, 180000);

  it('refuses v2 atomically when a Product it would adopt has a manual alias equal to another incoming name', async () => {
    await withKbV2Database('operator_alias', async (pool, db) => {
      await importProductionKbPackage(db, v1Dir);
      // an operator-created Product (no KB ID) that v2 adopts as KAIDA-P0801 by its RU name, with a manual alias that is the
      // v2 canonical KK name of the new KAIDA-P0802 «Пельмени с курицей»
      const operatorProduct = '90000000-0000-4000-8000-000000000801';
      await pool.query('INSERT INTO products (id, name) VALUES ($1, $2)', [operatorProduct, 'Пельмени с говядиной']);
      await pool.query('INSERT INTO product_aliases (id, product_id, name, locale) VALUES ($1, $2, $3, $4)',
        [randomUUID(), operatorProduct, 'Тауық етімен тұшпара', 'kk']);
      const operatorOffer = await insertOffer(pool, operatorProduct, 'Пельмени с говядиной');
      const before = await catalogState(pool);
      const beforeInstalledAt = await installedAt(pool);

      await expect(importProductionKbPackage(db)).rejects.toBeInstanceOf(ProductionKbImportError);
      await expect(importProductionKbPackage(db)).rejects.toThrow(/KAIDA-P0802 KK name conflicts with another Product: Тауық етімен тұшпара/);

      // nothing is adopted or created: the operator Product keeps no KB ID, the v1 install and every Catalog row are unchanged
      expect(await catalogState(pool)).toEqual(before);
      expect(await installedAt(pool)).toEqual(beforeInstalledAt);
      expect((await pool.query('SELECT kb_product_id FROM products WHERE id = $1', [operatorProduct])).rows[0].kb_product_id).toBeNull();
      expect((await pool.query('SELECT count(*) FROM products WHERE kb_product_id IN ($1, $2)', ['KAIDA-P0801', 'KAIDA-P0802'])).rows[0].count).toBe('0');
      expect(await resolveProduct(db, 'Тауық етімен тұшпара')).toEqual({ status: 'resolved', product: expect.objectContaining({ id: operatorProduct }) });
      expect((await pool.query('SELECT product_id FROM offers WHERE id = $1', [operatorOffer])).rows[0].product_id).toBe(operatorProduct);
    });
  }, 180000);

  it('exempts only the three pinned v1 KK collisions: an unpinned KB alias on a v1 Product refuses a repeat v1 import', async () => {
    await withKbV2Database('v1_unpinned_alias', async (pool, db) => {
      await importProductionKbPackage(db, v1Dir);
      // the pinned collisions themselves still install and repeat cleanly
      expect(await importProductionKbPackage(db, v1Dir)).toMatchObject({ adoptedProducts: 0, createdProducts: 0 });
      // an extra RU alias with a KB ID that is not in the pinned package, on «Баранина» (P0031), equal to «Говядина» (P0001)
      await pool.query('INSERT INTO product_aliases (id, product_id, name, locale, kb_alias_id) VALUES ($1, $2, $3, $4, $5)',
        [randomUUID(), await runtimeIdOf(pool, 'KAIDA-P0031'), 'Говядина', 'ru', 'A-99999']);
      const before = await catalogState(pool);
      const beforeInstalledAt = await installedAt(pool);

      await expect(importProductionKbPackage(db, v1Dir)).rejects.toBeInstanceOf(ProductionKbImportError);
      await expect(importProductionKbPackage(db, v1Dir)).rejects.toThrow(/KAIDA-P0001 RU name conflicts with another Product: Говядина/);
      expect(await catalogState(pool)).toEqual(before);
      expect(await installedAt(pool)).toEqual(beforeInstalledAt);
    });
  }, 180000);

  it('passes the deployment preflight catalog check and both local-bootstrap state checks after the default import', async () => {
    expect(PRODUCTION_KB_PACKAGE_CURRENT).toBe(PRODUCTION_KB_PACKAGE_V2);
    await withKbV2Database('ops_clean', async (pool, db) => {
      // the documented clean sequence: `pnpm db:migrate` (migrations + word-form sync) → `pnpm db:import:production-kb`
      await syncWordFormGroups(pool);
      expect(Number((await pool.query('SELECT count(*) FROM word_form_groups')).rows[0].count)).toBeGreaterThan(0);
      await importProductionKbPackage(db, v1Dir);
      // an installed v1 no longer matches what the import step installs
      expect(productionKbMatches(await readProductionKbState(pool))).toBe(false);
      await importProductionKbPackage(db);
      const state = await readProductionKbState(pool);
      expect(state).toMatchObject({ products: 985, kbProducts: 985, kbAliases: 985, categories: 44 });
      expect(productionKbMatches(state)).toBe(true);
      expect(await checkDbState(pool, 'clean', () => undefined)).toEqual([]);
    }, { seed: false });
    await withKbV2Database('ops_demo', async (pool, db) => {
      await importProductionKbPackage(db);
      expect(productionKbMatches(await readProductionKbState(pool))).toBe(true);
      expect(await checkDbState(pool, 'demo', () => undefined)).toEqual([]);
    });
  }, 180000);

  it('retains a previous name of an adopted Product only where no other Product owns it', async () => {
    await withKbV2Database('adopt_safe', async (pool, db) => {
      // a runtime Product without a KB ID whose KK name belongs to another Product of the package (P0276 «Каймак»)
      const runtimeSmetana = '90000000-0000-4000-8000-000000000275';
      await pool.query('INSERT INTO products (id, name) VALUES ($1, $2)', [runtimeSmetana, 'Сметана']);
      await pool.query(`INSERT INTO product_localized_names (product_id, locale, name) VALUES ($1, 'kk', 'Қаймақ'), ($1, 'ru', 'Сметана')`, [runtimeSmetana]);

      await importProductionKbPackage(db);

      expect(await runtimeIdOf(pool, 'KAIDA-P0275')).toBe(runtimeSmetana);
      expect(await resolveProduct(db, 'Қаймақ')).toEqual({ status: 'resolved', product: expect.objectContaining({ id: await runtimeIdOf(pool, 'KAIDA-P0276') }) });
      expect((await pool.query('SELECT name FROM product_aliases WHERE product_id = $1 AND kb_alias_id IS NULL', [runtimeSmetana])).rows).toEqual([]);
      // the seed KK name of «Баранина» is owned by no other Product and stays searchable as an alias of the same Product
      expect(await resolveProduct(db, 'Қой еті, жауырын')).toEqual({ status: 'resolved', product: { id: seedIds.lambProduct, name: 'Баранина' } });
    });
  }, 120000);

  it('rejects a corrupted or tampered package atomically and leaves an installed v1 database unchanged', async () => {
    await withKbV2Database('rollback', async (pool, db) => {
      await importProductionKbPackage(db, v1Dir);
      const before = await catalogState(pool);

      const corrupt = await copyPackage(v2Dir);
      const tampered = await copyPackage(v2Dir);
      try {
        await writeFile(join(corrupt, 'manifest.json'), '{"package_name": "kaida-kb-v2", ', 'utf8');
        await expect(importProductionKbPackage(db, corrupt)).rejects.toBeInstanceOf(ProductionKbImportError);

        const productsPath = join(tampered, 'products.csv');
        await writeFile(productsPath, (await readFile(productsPath, 'utf8')).replace('Пельмени с говядиной', 'Пельмени tampered'), 'utf8');
        await expect(importProductionKbPackage(db, tampered)).rejects.toBeInstanceOf(ProductionKbImportError);
        // the pinned manifest itself is genuine, so the file hash check catches the CSV change
        await expect(importProductionKbPackage(db, tampered)).rejects.toThrow(/file hash mismatch for products.csv/);
      } finally {
        await rm(corrupt, { recursive: true, force: true });
        await rm(tampered, { recursive: true, force: true });
      }
      expect(await catalogState(pool)).toEqual(before);
    });
  }, 120000);

  it('refuses to install v1 over an installed v2 and changes nothing', async () => {
    await withKbV2Database('downgrade', async (pool, db) => {
      await importProductionKbPackage(db);
      const before = await catalogState(pool);
      await expect(importProductionKbPackage(db, v1Dir)).rejects.toThrow(/older than the installed/);
      expect(await catalogState(pool)).toEqual(before);
    });
  }, 120000);

  it('finds new semi-finished and frozen Products through suggestions and word-form Search', async () => {
    await withKbV2Database('search_smoke', async (pool, db) => {
      await importProductionKbPackage(db);
      await syncWordFormGroups(pool);
      const pelmeni = await runtimeIdOf(pool, 'KAIDA-P0801');
      const manty = await runtimeIdOf(pool, 'KAIDA-P0809');
      const borsch = await runtimeIdOf(pool, 'KAIDA-P0854');
      const pelmeniOffer = await insertOffer(pool, pelmeni, 'Пельмени домашние');
      const mantyOffer = await insertOffer(pool, manty, 'Манты с говядиной');
      const borschOffer = await insertOffer(pool, borsch, 'Борщ замороженный');

      const ids = async (query: string) => (await searchOffers(query, db)).offers.map((offer) => offer.id);
      expect(await ids('пельменей')).toContain(pelmeniOffer);
      expect(await ids('мантов')).toContain(mantyOffer);
      expect(await ids('борща')).toContain(borschOffer);
      // KK aliases / names resolve the Product: «тұшпара» is a KK alias of P0801
      expect(await ids('тұшпара')).toContain(pelmeniOffer);

      const suggested = async (query: string, locale: 'ru' | 'kk') => (await suggestCatalogProducts(db, query, locale)).map((s) => s.id);
      expect(await suggested('пельмени', 'ru')).toContain(pelmeni);
      expect(await suggested('манты', 'ru')).toContain(manty);
      expect(await suggested('тұшпара', 'kk')).toContain(pelmeni);
      expect(await suggested('мәнті', 'kk')).toContain(manty);
    });
  }, 120000);
});
