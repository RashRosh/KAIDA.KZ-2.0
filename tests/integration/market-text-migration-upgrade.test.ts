import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

// B-MARKET-TEXT: additive migration 0041 (markets directory + optional market text on locations) over existing points.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0041_market_directory_and_location_text';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 41)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 41);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-market-text-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

const ids = {
  seller: 'c9410000-0000-4000-8000-000000000001',
  market: 'c9410000-0000-4000-8000-000000000011',
  shop: 'c9410000-0000-4000-8000-000000000012',
  missingMarket: 'c9410000-0000-4000-8000-000000000099',
};

const SLUGS = [
  'zelenyy-bazar', 'altyn-orda', 'barlyk', 'tastak', 'saryarka', 'optovka-rozybakieva', 'turksib', 'barys',
  'zhetysu-semirechye', 'kenzhekhan', 'arystan', 'aynabulak', 'orbita', 'almaty-1', 'alatau-1',
];

describe('market-text migration 0041 upgrade path on PostgreSQL 18', () => {
  it('keeps existing points valid with NULL market fields, seeds 15 Almaty markets once and enforces the constraints', async () => {
    await withMigrationTestDatabase({ name: 'kaida_market_text_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }

      await pool.query('INSERT INTO sellers(id, display_name) VALUES($1, $2)', [ids.seller, 'Upgrade seller']);
      await pool.query(
        "INSERT INTO locations(id, seller_id, name, address_text, type) VALUES($1,$3,'Павильон 14 · Зелёный базар','Алматы, Жибек Жолы, 53','market'),($2,$3,'Магазин','Алматы, Абая, 1','shop')",
        [ids.market, ids.shop, ids.seller],
      );
      const before = (await pool.query('SELECT * FROM locations ORDER BY id')).rows;

      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });
      // Idempotent second run.
      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });

      const after = (await pool.query('SELECT * FROM locations ORDER BY id')).rows;
      expect(after).toEqual(before.map((row) => ({
        ...row,
        market_id: null,
        market_custom_name: null,
        market_pavilion: null,
        market_row: null,
        market_stall: null,
        market_landmark: null,
        // S-TG-CONTACT: later additive migration 0042 adds nullable telegram_verified_at.
        telegram_verified_at: null,
        // admin-rbac-test-mode: later additive migration 0047 adds nullable test_batch_id.
        test_batch_id: null,
      })));

      const markets = (await pool.query('SELECT id, slug, name_ru, name_kk, city, address_text, is_active, sort_order FROM markets ORDER BY sort_order, name_ru')).rows;
      expect(markets.map((market) => market.slug)).toEqual(SLUGS);
      expect(markets[0]).toMatchObject({ slug: 'zelenyy-bazar', name_ru: 'Зелёный базар', name_kk: 'Көк базар', city: 'Алматы', address_text: 'Алматы, ул. Жибек Жолы, 53', is_active: true });
      expect(new Set(markets.map((market) => market.id)).size).toBe(15);

      // The seed is idempotent on its own as well (ON CONFLICT (slug) DO NOTHING).
      const migrationSql = await readFile(join(MIGRATIONS, `${TAG}.sql`), 'utf8');
      const seed = migrationSql.split('--> statement-breakpoint').find((statement) => statement.includes('INSERT INTO "markets"'))!;
      await pool.query(seed);
      expect(Number((await pool.query('SELECT count(*) FROM markets')).rows[0].count)).toBe(15);

      // A point can describe its place inside a market.
      const zelenyy = markets[0].id as string;
      await pool.query(
        "UPDATE locations SET market_id=$2, market_pavilion='2', market_row='4', market_stall='15', market_landmark='Вход с ул. Зенкова' WHERE id=$1",
        [ids.market, zelenyy],
      );
      await pool.query("UPDATE locations SET market_custom_name='Рынок Шыгыс' WHERE id=$1", [ids.shop]);

      // Constraints.
      await expect(pool.query('UPDATE locations SET market_id=$2 WHERE id=$1', [ids.market, ids.missingMarket])).rejects.toThrow(/foreign key/);
      await expect(pool.query('UPDATE locations SET market_id=$2 WHERE id=$1', [ids.shop, zelenyy])).rejects.toThrow(/locations_market_choice_exclusive/);
      await expect(pool.query("UPDATE locations SET market_custom_name='  ' WHERE id=$1", [ids.shop])).rejects.toThrow(/locations_market_custom_name_length/);
      await expect(pool.query('UPDATE locations SET market_custom_name=$2 WHERE id=$1', [ids.shop, 'а'.repeat(121)])).rejects.toThrow(/locations_market_custom_name_length/);
      await expect(pool.query('UPDATE locations SET market_pavilion=$2 WHERE id=$1', [ids.market, 'а'.repeat(61)])).rejects.toThrow(/locations_market_pavilion_length/);
      await expect(pool.query('UPDATE locations SET market_row=$2 WHERE id=$1', [ids.market, 'а'.repeat(41)])).rejects.toThrow(/locations_market_row_length/);
      await expect(pool.query('UPDATE locations SET market_stall=$2 WHERE id=$1', [ids.market, ''])).rejects.toThrow(/locations_market_stall_length/);
      await expect(pool.query('UPDATE locations SET market_landmark=$2 WHERE id=$1', [ids.market, 'а'.repeat(201)])).rejects.toThrow(/locations_market_landmark_length/);
      // A directory market in use cannot be deleted (ON DELETE RESTRICT).
      await expect(pool.query('DELETE FROM markets WHERE id=$1', [zelenyy])).rejects.toThrow(/foreign key/);
      await expect(pool.query("INSERT INTO markets(id, slug, name_ru, name_kk, address_text) VALUES(gen_random_uuid(), 'blank', ' ', 'x', 'x')"))
        .rejects.toThrow(/markets_name_ru_length/);
      await expect(pool.query("INSERT INTO markets(id, slug, name_ru, name_kk, address_text) VALUES(gen_random_uuid(), 'zelenyy-bazar', 'x', 'x', 'x')"))
        .rejects.toThrow(/markets_slug_key/);

      const indexes = (await pool.query("SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN ('markets_active_sort_idx', 'locations_market_id_idx') ORDER BY indexname")).rows;
      expect(indexes.map((row) => row.indexname)).toEqual(['locations_market_id_idx', 'markets_active_sort_idx']);
      expect(indexes[0].indexdef).toMatch(/WHERE \(market_id IS NOT NULL\)/);
      expect(indexes[1].indexdef).toMatch(/\(sort_order, name_ru\) WHERE \(is_active = true\)/);
    });
  }, 30_000);
});
