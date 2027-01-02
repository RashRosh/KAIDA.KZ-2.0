import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { PERF_SEARCH_GEO_COLUMNS, SELLER_ARCHIVE_COLUMNS, TEST_MODE_BATCH_COLUMNS, withMigrationTestDatabase } from './migration-test-database';

// operator-free-title-catalog: additive migration 0037 on existing products, offers and removals.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0037_operator_catalog_actions';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 37)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 37);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-operator-catalog-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

const ids = {
  owner: 'c9370000-0000-4000-8000-000000000001',
  operator: 'c9370000-0000-4000-8000-000000000002',
  seller: 'c9370000-0000-4000-8000-000000000011',
  location: 'c9370000-0000-4000-8000-000000000021',
  linked: 'c9370000-0000-4000-8000-000000000031',
  free: 'c9370000-0000-4000-8000-000000000032',
  card: 'c9370000-0000-4000-8000-000000000041',
  freeCard: 'c9370000-0000-4000-8000-000000000042',
  product: 'c9370000-0000-4000-8000-000000000051',
  removal: 'c9370000-0000-4000-8000-000000000061',
};

describe('operator catalog migration upgrade path on PostgreSQL 18', () => {
  it('keeps existing rows, adds the two tables with their constraints and is safe to run again', async () => {
    await withMigrationTestDatabase({ name: 'kaida_operator_catalog_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      await pool.query('INSERT INTO users(id,phone_e164,created_at) VALUES($1,$2,now()),($3,$4,now())',
        [ids.owner, '+77000937001', ids.operator, '+77000937002']);
      await pool.query('INSERT INTO sellers(id,display_name,owner_user_id) VALUES($1,$2,$3)', [ids.seller, 'Продавец', ids.owner]);
      await pool.query("INSERT INTO locations(id,seller_id,name,type,address_text) VALUES($1,$2,'Точка','shop','ул. 1')", [ids.location, ids.seller]);
      await pool.query("INSERT INTO products(id,name) VALUES($1,'Курага')", [ids.product]);
      await pool.query(`INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code,product_id)
        VALUES($1,$2,$3,'active','2026-12-01T00:00:00Z','Курага','курага',$4,1000,'KZT','kg',$5),
              ($6,$2,$3,'active','2026-12-01T00:00:00Z','Урюк рыночный','урюк рыночный',$7,900,'KZT','kg',NULL)`,
      [ids.linked, ids.seller, ids.location, ids.card, ids.product, ids.free, ids.freeCard]);
      await pool.query("INSERT INTO offer_card_removals(id,card_id,seller_id,reason,removed_by_user_id) VALUES($1,$2,$3,'other',$4)",
        [ids.removal, ids.freeCard, ids.seller, ids.operator]);
      const offersBefore = (await pool.query('SELECT * FROM offers ORDER BY id')).rows;
      const productsBefore = (await pool.query('SELECT * FROM products ORDER BY id')).rows;
      const removalsBefore = (await pool.query('SELECT * FROM offer_card_removals ORDER BY id')).rows;

      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });
      // A second run applies nothing and fails nothing.
      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });

      // perf-search-geo (0038) adds the derived columns: the removed card is marked, nothing else changes.
      expect((await pool.query('SELECT * FROM offers ORDER BY id')).rows).toEqual(offersBefore.map((row) => ({
        ...row, ...PERF_SEARCH_GEO_COLUMNS, ...SELLER_ARCHIVE_COLUMNS, ...TEST_MODE_BATCH_COLUMNS, is_operator_removed: row.card_id === ids.freeCard,
      })));
      expect((await pool.query('SELECT * FROM products ORDER BY id')).rows).toEqual(productsBefore);
      expect((await pool.query('SELECT * FROM offer_card_removals ORDER BY id')).rows).toEqual(removalsBefore);
      expect((await pool.query('SELECT count(*)::int AS n FROM operator_catalog_dismissals')).rows[0].n).toBe(0);
      expect((await pool.query('SELECT count(*)::int AS n FROM operator_catalog_audit')).rows[0].n).toBe(0);

      // Dismissals: one row per card, an existing operator.
      const dismissal = (await pool.query('INSERT INTO operator_catalog_dismissals(card_id,operator_user_id) VALUES($1,$2) RETURNING dismissed_at', [ids.freeCard, ids.operator])).rows[0];
      expect(dismissal.dismissed_at).toBeInstanceOf(Date);
      await expect(pool.query('INSERT INTO operator_catalog_dismissals(card_id,operator_user_id) VALUES($1,$2)', [ids.freeCard, ids.operator]))
        .rejects.toThrow(/operator_catalog_dismissals_pkey/);
      await expect(pool.query('INSERT INTO operator_catalog_dismissals(card_id,operator_user_id) VALUES($1,$2)', [ids.card, ids.seller]))
        .rejects.toThrow(/foreign key/);

      // Audit: allowed actions, FK to products and users, defaults.
      const row = (await pool.query("INSERT INTO operator_catalog_audit(operator_user_id,action,card_id,product_id,details) VALUES($1,'link_card',$2,$3,'{\"offers\":1}'::jsonb) RETURNING id, created_at, details",
        [ids.operator, ids.freeCard, ids.product])).rows[0];
      expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(row.created_at).toBeInstanceOf(Date);
      expect(row.details).toEqual({ offers: 1 });
      for (const action of ['unlink_card', 'create_product', 'dismiss_card', 'undismiss_card']) {
        await pool.query('INSERT INTO operator_catalog_audit(operator_user_id,action) VALUES($1,$2)', [ids.operator, action]);
      }
      await expect(pool.query("INSERT INTO operator_catalog_audit(operator_user_id,action) VALUES($1,'merge_products')", [ids.operator]))
        .rejects.toThrow(/operator_catalog_audit_action_allowed/);
      await expect(pool.query("INSERT INTO operator_catalog_audit(operator_user_id,action,product_id) VALUES($1,'link_card',$2)", [ids.operator, ids.card]))
        .rejects.toThrow(/foreign key/);
      await expect(pool.query("INSERT INTO operator_catalog_audit(operator_user_id,action) VALUES($1,'link_card')", [ids.card]))
        .rejects.toThrow(/foreign key/);

      const indexes = (await pool.query("SELECT indexname FROM pg_indexes WHERE tablename='operator_catalog_audit' ORDER BY indexname")).rows.map((r) => r.indexname);
      expect(indexes).toEqual(['operator_catalog_audit_card_id_idx', 'operator_catalog_audit_created_at_idx', 'operator_catalog_audit_pkey']);
    });
  });
});
