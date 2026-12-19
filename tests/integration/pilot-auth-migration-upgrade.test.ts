import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

// pilot-auth-telegram-otp: additive migration 0040 on existing users/auth tables.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0040_pilot_auth_telegram_otp';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 40)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 40);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-pilot-auth-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

const ids = {
  operator: 'c9400000-0000-4000-8000-000000000001',
  challenge: 'c9400000-0000-4000-8000-000000000011',
  missingUser: 'c9400000-0000-4000-8000-000000000099',
};

describe('pilot-auth-telegram-otp migration 0040 upgrade path on PostgreSQL 18', () => {
  it('preserves existing users/challenges, creates all 4 tables with constraints and indexes, and is idempotent', async () => {
    await withMigrationTestDatabase({ name: 'kaida_pilot_auth_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }

      await pool.query('INSERT INTO users(id, phone_e164, created_at) VALUES($1, $2, now())', [ids.operator, '+77000940001']);
      const usersBefore = (await pool.query('SELECT * FROM users ORDER BY id')).rows;

      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });
      // Idempotent second run.
      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });

      expect((await pool.query('SELECT * FROM users ORDER BY id')).rows).toEqual(usersBefore);

      // 1. telegram_otp_links constraints.
      await pool.query('INSERT INTO telegram_otp_links(phone_e164, telegram_user_id, telegram_chat_id) VALUES($1, $2, $3)', ['+77000940002', 940001, 940001]);
      await expect(pool.query('INSERT INTO telegram_otp_links(phone_e164, telegram_user_id, telegram_chat_id) VALUES($1, $2, $3)', ['bad', 940002, 940002]))
        .rejects.toThrow(/telegram_otp_links_phone_e164_format/);
      await expect(pool.query('INSERT INTO telegram_otp_links(phone_e164, telegram_user_id, telegram_chat_id) VALUES($1, $2, $3)', ['+77000940003', 940001, 940003]))
        .rejects.toThrow(/telegram_otp_links_telegram_user_id_key/);

      // 2. telegram_otp_link_tokens constraints.
      const digest = 'a'.repeat(64);
      const createdAt = new Date('2026-12-19T10:00:00Z');
      const expiresAt = new Date('2026-12-19T10:05:00Z');
      await pool.query(
        'INSERT INTO telegram_otp_link_tokens(token_digest, purpose, challenge_id, phone_e164, code_encrypted, locale, created_at, expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [digest, 'login', ids.challenge, '+77000940002', 'v1:iv:tag:ct', 'kk', createdAt, expiresAt],
      );
      await expect(pool.query(
        'INSERT INTO telegram_otp_link_tokens(token_digest, purpose, challenge_id, phone_e164, locale, created_at, expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
        ['b'.repeat(64), 'other', ids.challenge, '+77000940002', 'ru', createdAt, expiresAt],
      )).rejects.toThrow(/telegram_otp_link_tokens_purpose_allowed/);
      await expect(pool.query(
        'INSERT INTO telegram_otp_link_tokens(token_digest, purpose, challenge_id, phone_e164, locale, created_at, expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
        ['c'.repeat(64), 'login', ids.challenge, '+77000940002', 'ru', expiresAt, createdAt],
      )).rejects.toThrow(/telegram_otp_link_tokens_expiry_after_creation/);

      // 3. operator_manual_otp_events constraints + FK.
      const event = (await pool.query(
        'INSERT INTO operator_manual_otp_events(operator_user_id, target_phone_e164, purpose, challenge_id, reason) VALUES($1,$2,$3,$4,$5) RETURNING id, created_at',
        [ids.operator, '+77000940002', 'login', ids.challenge, 'Нет Telegram при онбординге'],
      )).rows[0];
      expect(event.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(event.created_at).toBeInstanceOf(Date);
      await expect(pool.query(
        'INSERT INTO operator_manual_otp_events(operator_user_id, target_phone_e164, purpose, challenge_id, reason) VALUES($1,$2,$3,$4,$5)',
        [ids.operator, '+77000940002', 'login', ids.challenge, '   '],
      )).rejects.toThrow(/operator_manual_otp_events_reason_length/);
      await expect(pool.query(
        'INSERT INTO operator_manual_otp_events(operator_user_id, target_phone_e164, purpose, challenge_id, reason) VALUES($1,$2,$3,$4,$5)',
        [ids.missingUser, '+77000940002', 'login', ids.challenge, 'Причина'],
      )).rejects.toThrow(/foreign key/);

      // 4. pilot_seller_allowlist constraints.
      await pool.query(
        'INSERT INTO pilot_seller_allowlist(phone_e164, note, added_by_user_id) VALUES($1,$2,$3)',
        ['+77000940002', 'Пилотная точка', ids.operator],
      );
      await expect(pool.query(
        'INSERT INTO pilot_seller_allowlist(phone_e164, note) VALUES($1,$2)',
        ['+77000940003', 'x'.repeat(201)],
      )).rejects.toThrow(/pilot_seller_allowlist_note_length/);

      const tokenIndexes = (await pool.query("SELECT indexname FROM pg_indexes WHERE tablename='telegram_otp_link_tokens' ORDER BY indexname")).rows.map((r) => r.indexname);
      expect(tokenIndexes).toEqual([
        'telegram_otp_link_tokens_expires_at_idx',
        'telegram_otp_link_tokens_pending_user_active_idx',
        'telegram_otp_link_tokens_phone_purpose_created_idx',
        'telegram_otp_link_tokens_pkey',
      ]);
    });
  }, 20_000);
});
