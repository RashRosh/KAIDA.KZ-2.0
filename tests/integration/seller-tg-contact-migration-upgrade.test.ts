import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

// seller-tg-contact §5: additive migration 0042 over existing points, sellers and the P2 login link tables.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0042_seller_telegram_contact';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 42)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 42);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-seller-tg-contact-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

const id = (n: number) => `c9420000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('seller-tg-contact migration 0042 upgrade path on PostgreSQL 18', () => {
  it('changes no existing row, keeps typed usernames, adds NULL telegram_verified_at and enforces the new constraints', async () => {
    await withMigrationTestDatabase({ name: 'kaida_seller_tg_contact_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }

      await pool.query("INSERT INTO users(id, phone_e164, created_at) VALUES($1, '+77000942001', now())", [id(1)]);
      await pool.query("INSERT INTO sellers(id, display_name, owner_user_id, telegram_username) VALUES($1, 'Продавец', $2, 'legacy_shop')", [id(11), id(1)]);
      await pool.query(
        "INSERT INTO locations(id, seller_id, name, address_text, type, telegram_username) VALUES($1,$3,'Typed','Алматы, 1','shop','typed_shop'),($2,$3,'Empty','Алматы, 2','market',NULL)",
        [id(21), id(22), id(11)],
      );
      await pool.query('INSERT INTO telegram_otp_links(phone_e164, telegram_user_id, telegram_chat_id) VALUES($1, $2, $2)', ['+77000942001', 942001]);
      const tables = ['users', 'sellers', 'locations', 'telegram_otp_links', 'telegram_otp_link_tokens'];
      const dump = async () => Object.fromEntries(await Promise.all(tables.map(async (table) =>
        [table, (await pool.query(`SELECT * FROM ${table} ORDER BY 1`)).rows] as const)));
      const before = await dump();

      await migrate(rawDb, { migrationsFolder: MIGRATIONS });
      // Idempotent second run.
      await migrate(rawDb, { migrationsFolder: MIGRATIONS });

      const after = await dump();
      expect(after.locations).toEqual((before.locations as Array<Record<string, unknown>>).map((row) => ({ ...row, telegram_verified_at: null, test_batch_id: null })));
      expect(after.sellers).toEqual((before.sellers as Array<Record<string, unknown>>).map((row) => ({ ...row, test_batch_id: null })));
      // D-1 = A: the typed username is kept, not deleted.
      expect((after.locations as Array<{ telegram_username: string | null }>).map((row) => row.telegram_username)).toEqual(['typed_shop', null]);
      expect({ ...after, locations: before.locations, sellers: before.sellers }).toEqual(before);

      expect((await pool.query('SELECT count(*)::int AS n FROM seller_telegram_contacts')).rows[0].n).toBe(0);
      expect((await pool.query('SELECT count(*)::int AS n FROM telegram_contact_link_tokens')).rows[0].n).toBe(0);

      // Contact constraints.
      const now = new Date('2026-12-20T10:00:00Z');
      await pool.query('INSERT INTO seller_telegram_contacts(seller_id, telegram_user_id, telegram_username, linked_at, username_checked_at, updated_at) VALUES($1,$2,$3,$4,$4,$4)', [id(11), 942001, 'shop_one', now]);
      await expect(pool.query('INSERT INTO seller_telegram_contacts(seller_id, telegram_user_id, telegram_username, linked_at, username_checked_at, updated_at) VALUES($1,$2,NULL,$3,$3,$3)', [id(11), 942002, now]))
        .rejects.toThrow(/seller_telegram_contacts_pkey/);
      await pool.query("INSERT INTO sellers(id, display_name) VALUES($1, 'Второй')", [id(12)]);
      await expect(pool.query('INSERT INTO seller_telegram_contacts(seller_id, telegram_user_id, telegram_username, linked_at, username_checked_at, updated_at) VALUES($1,$2,$3,$4,$4,$4)', [id(12), 942001, '@Bad', now]))
        .rejects.toThrow(/seller_telegram_contacts_username_format/);
      await expect(pool.query('INSERT INTO seller_telegram_contacts(seller_id, telegram_user_id, telegram_username, linked_at, username_checked_at, updated_at) VALUES($1,$2,NULL,$3,$3,$3)', [id(12), 0, now]))
        .rejects.toThrow(/seller_telegram_contacts_user_id_positive/);
      // One person may run two sellers: the Telegram user id is not unique.
      await pool.query('INSERT INTO seller_telegram_contacts(seller_id, telegram_user_id, telegram_username, linked_at, username_checked_at, updated_at) VALUES($1,$2,NULL,$3,$3,$3)', [id(12), 942001, now]);
      await expect(pool.query('INSERT INTO seller_telegram_contacts(seller_id, telegram_user_id, linked_at, username_checked_at, updated_at) VALUES($1,$2,$3,$3,$3)', [id(99), 942003, now]))
        .rejects.toThrow(/seller_telegram_contacts_seller_id_sellers_id_fk|foreign key/);

      // Token constraints.
      const later = new Date('2026-12-20T10:15:00Z');
      await pool.query('INSERT INTO telegram_contact_link_tokens(token_digest, seller_id, locale, created_at, expires_at) VALUES($1,$2,$3,$4,$5)', ['b'.repeat(64), id(11), 'kk', now, later]);
      await expect(pool.query('INSERT INTO telegram_contact_link_tokens(token_digest, seller_id, locale, created_at, expires_at) VALUES($1,$2,$3,$4,$5)', ['raw-token', id(11), 'ru', now, later]))
        .rejects.toThrow(/telegram_contact_link_tokens_digest_format/);
      await expect(pool.query('INSERT INTO telegram_contact_link_tokens(token_digest, seller_id, locale, created_at, expires_at) VALUES($1,$2,$3,$4,$5)', ['c'.repeat(64), id(11), 'en', now, later]))
        .rejects.toThrow(/telegram_contact_link_tokens_locale_allowed/);
      await expect(pool.query('INSERT INTO telegram_contact_link_tokens(token_digest, seller_id, locale, created_at, expires_at) VALUES($1,$2,$3,$4,$4)', ['d'.repeat(64), id(11), 'ru', now]))
        .rejects.toThrow(/telegram_contact_link_tokens_expiry_after_creation/);

      const indexes = (await pool.query("SELECT indexname FROM pg_indexes WHERE tablename IN ('seller_telegram_contacts','telegram_contact_link_tokens') ORDER BY indexname")).rows.map((row) => row.indexname);
      expect(indexes).toEqual([
        'seller_telegram_contacts_pkey',
        'seller_telegram_contacts_telegram_user_id_idx',
        'telegram_contact_link_tokens_expires_at_idx',
        'telegram_contact_link_tokens_pkey',
        'telegram_contact_link_tokens_seller_created_idx',
      ]);

      // Deleting a seller removes its contact and tokens (no orphan with a Telegram id).
      await pool.query('DELETE FROM locations WHERE seller_id=$1', [id(11)]);
      await pool.query('DELETE FROM sellers WHERE id=$1', [id(11)]);
      expect((await pool.query('SELECT count(*)::int AS n FROM seller_telegram_contacts WHERE seller_id=$1', [id(11)])).rows[0].n).toBe(0);
      expect((await pool.query('SELECT count(*)::int AS n FROM telegram_contact_link_tokens WHERE seller_id=$1', [id(11)])).rows[0].n).toBe(0);
    });
  });
});
