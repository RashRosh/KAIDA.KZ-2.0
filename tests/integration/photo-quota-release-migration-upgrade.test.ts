import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0045_photo_quota_release';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 45)?.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 45);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-photo-quota-release-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

const id = (n: number) => `c9450000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('PH5 migration 0045 upgrade path (0044 -> 0045) on PostgreSQL 18', () => {
  it('adds NULL photos.released_at and partial index without altering any pre-existing photo row', async () => {
    await withMigrationTestDatabase({ name: 'kaida_photo_quota_release_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }

      await pool.query("INSERT INTO users(id, phone_e164, created_at) VALUES($1, '+77000945001', now())", [id(1)]);
      await pool.query('INSERT INTO photos(id, owner_user_id, width, height) VALUES($1, $2, 1200, 800)', [id(51), id(1)]);
      const before = (await pool.query('SELECT * FROM photos ORDER BY id')).rows;

      await migrate(rawDb, { migrationsFolder: MIGRATIONS });
      await migrate(rawDb, { migrationsFolder: MIGRATIONS });

      const after = (await pool.query('SELECT * FROM photos ORDER BY id')).rows;
      expect(after).toEqual(before.map((row) => ({ ...row, released_at: null, test_batch_id: null })));

      const indexes = (await pool.query(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename='photos' AND indexname='photos_owner_unreleased_created_idx'",
      )).rows;
      expect(indexes).toHaveLength(1);
      expect(indexes[0]!.indexdef).toContain('released_at IS NULL');
    });
  });
});
