import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

// seller-archive §5: additive migration 0043 (offers.deleted_at, offers.deleted_reason, offers_deletion_valid) over
// existing Offers, photos and visibility indexes.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0043_offer_seller_deletion';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 43)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 43);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-seller-archive-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

const id = (n: number) => `c9430000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('seller-archive migration 0043 upgrade path on PostgreSQL 18', () => {
  it('changes no existing row or index, adds NULL deleted_at / deleted_reason and enforces the deletion constraint', async () => {
    await withMigrationTestDatabase({ name: 'kaida_seller_archive_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }

      await pool.query("INSERT INTO users(id, phone_e164, created_at) VALUES($1, '+77000943001', now())", [id(1)]);
      await pool.query("INSERT INTO sellers(id, display_name, owner_user_id) VALUES($1, 'Продавец', $2)", [id(11), id(1)]);
      await pool.query("INSERT INTO locations(id, seller_id, name, type, address_text) VALUES($1, $2, 'Точка', 'shop', 'ул. 1')", [id(21), id(11)]);
      await pool.query(`INSERT INTO offers(id, seller_id, location_id, status, last_confirmed_at, title, title_search, card_id, price_amount, price_currency, price_unit_code)
        VALUES ($1,$3,$4,'active','2026-11-01T00:00:00Z','Груши','груши',$1,1000,'KZT','kg'),
               ($2,$3,$4,'inactive','2026-11-01T00:00:00Z','Сыр','сыр',$2,1000,'KZT','kg')`, [id(31), id(32), id(11), id(21)]);
      await pool.query('INSERT INTO photos(id, owner_user_id, width, height) VALUES($1, $2, 600, 400)', [id(51), id(1)]);
      await pool.query('INSERT INTO offer_photos(offer_id, photo_id, position) VALUES($1, $2, 0)', [id(31), id(51)]);
      const tables = ['users', 'sellers', 'locations', 'offers', 'photos', 'offer_photos'];
      const dump = async () => Object.fromEntries(await Promise.all(tables.map(async (table) =>
        [table, (await pool.query(`SELECT * FROM ${table} ORDER BY 1, 2`)).rows] as const)));
      const indexes = async () => (await pool.query("SELECT indexname, indexdef FROM pg_indexes WHERE tablename='offers' ORDER BY indexname")).rows;
      const before = await dump();
      const indexesBefore = await indexes();

      await migrate(rawDb, { migrationsFolder: MIGRATIONS });
      // Idempotent second run.
      await migrate(rawDb, { migrationsFolder: MIGRATIONS });

      const after = await dump();
      expect(after.offers).toEqual((before.offers as Array<Record<string, unknown>>).map((row) => ({ ...row, deleted_at: null, deleted_reason: null, test_batch_id: null })));
      expect(after.photos).toEqual((before.photos as Array<Record<string, unknown>>).map((row) => ({ ...row, released_at: null, test_batch_id: null })));
      expect(after.locations).toEqual((before.locations as Array<Record<string, unknown>>).map((row) => ({ ...row, test_batch_id: null })));
      expect(after.sellers).toEqual((before.sellers as Array<Record<string, unknown>>).map((row) => ({ ...row, test_batch_id: null })));
      expect({ ...after, offers: before.offers, photos: before.photos, locations: before.locations, sellers: before.sellers }).toEqual(before);
      // The visibility indexes are untouched; only the additive 0047 partial index offers_test_batch_id_idx is added.
      const indexesAfter = await indexes();
      const additiveTestBatchIndex = indexesAfter.filter((idx) => idx.indexname === 'offers_test_batch_id_idx');
      expect(additiveTestBatchIndex).toHaveLength(1);
      expect(indexesAfter.filter((idx) => idx.indexname !== 'offers_test_batch_id_idx')).toEqual(indexesBefore);

      // Soft deletion: switched off, with the moment and an allowed reason — and never switched back on.
      await pool.query("UPDATE offers SET status='inactive', deleted_at=now(), deleted_reason='seller' WHERE id=$1", [id(31)]);
      await expect(pool.query("UPDATE offers SET status='active' WHERE id=$1", [id(31)])).rejects.toThrow(/offers_deletion_valid/);
      await expect(pool.query("UPDATE offers SET deleted_at=now(), deleted_reason='other' WHERE id=$1", [id(32)])).rejects.toThrow(/offers_deletion_valid/);
      await expect(pool.query('UPDATE offers SET deleted_at=now() WHERE id=$1', [id(32)])).rejects.toThrow(/offers_deletion_valid/);
      await expect(pool.query("UPDATE offers SET deleted_reason='seller' WHERE id=$1", [id(32)])).rejects.toThrow(/offers_deletion_valid/);
      await pool.query("UPDATE offers SET deleted_at=now(), deleted_reason='archive_expiry' WHERE id=$1", [id(32)]);
      // Photos and their links are never removed by the deletion.
      expect((await pool.query('SELECT count(*)::int AS n FROM offer_photos WHERE offer_id=$1', [id(31)])).rows[0].n).toBe(1);
    });
  });
});
