import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

// buyer-action-events: the migration is additive — one new table, existing data untouched.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0035_buyer_action_events';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 35)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 35);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-buyer-action-events-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

describe('buyer_action_events migration upgrade path on PostgreSQL 18', () => {
  it('adds the table additively, keeps existing data, and enforces its constraints', async () => {
    await withMigrationTestDatabase({ name: 'kaida_buyer_action_events_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      const productId = '10000000-0000-4000-8000-000000003501';
      await pool.query('INSERT INTO products (id,name) VALUES ($1,$2)', [productId, 'Action events migration product']);
      expect((await pool.query("SELECT to_regclass('public.buyer_action_events') AS name")).rows[0].name).toBeNull();

      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });

      expect((await pool.query('SELECT name FROM products WHERE id=$1', [productId])).rows[0].name).toBe('Action events migration product');
      const columns = await pool.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'buyer_action_events' ORDER BY column_name");
      // seller-rating §3.6 (PO 09.12.2026): the only identity-like column is the optional anonymous visitor key (0036).
      expect(columns.rows.map((row) => row.column_name)).toEqual(['action', 'channel', 'id', 'location_id', 'occurred_at', 'offer_id', 'origin', 'seller_id', 'surface', 'visitor_key_hash']);
      const insert = (action: string, channel: string | null, surface = 'search', origin = 'dev') => pool.query(
        `INSERT INTO buyer_action_events (occurred_at, offer_id, location_id, seller_id, action, channel, surface, origin)
         VALUES (now(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $1, $2, $3, $4)`,
        [action, channel, surface, origin],
      );
      await insert('route', null);
      await insert('contact', 'phone', 'offer');
      await expect(insert('route', 'phone')).rejects.toThrow();
      await expect(insert('contact', null)).rejects.toThrow();
      await expect(insert('contact', 'email')).rejects.toThrow();
      await expect(insert('route', null, 'nearby')).rejects.toThrow();
      await expect(insert('route', null, 'search', 'production')).rejects.toThrow();
    });
  });
});
