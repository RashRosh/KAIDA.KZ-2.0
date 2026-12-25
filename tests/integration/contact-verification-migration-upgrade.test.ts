import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

describe('PH4 0044_contact_verification_protection additive migration upgrade', () => {
  it('upgrades 0043 -> 0044 preserving existing contact_verification_challenges and auth_sessions rows, enforcing failed_attempts >= 0, and creating all 3 indexes', async () => {
    await withMigrationTestDatabase({ name: 'kaida_contact_otp_0044_upgrade_test', maxConnections: 2 }, async (pool) => {
      const journal = JSON.parse(await readFile('drizzle/migrations/meta/_journal.json', 'utf8')) as {
        entries: { idx: number; tag: string }[];
      };
      async function apply(tag: string) {
        for (const stmt of (await readFile(`drizzle/migrations/${tag}.sql`, 'utf8')).split('--> statement-breakpoint')) {
          if (stmt.trim()) await pool.query(stmt);
        }
      }

      for (const entry of journal.entries.filter((entry) => entry.idx < 44)) {
        await apply(entry.tag);
      }

      const userId = '44000000-0000-4000-8000-000000000001';
      const challengeId = '44000000-0000-4000-8000-000000000002';
      const sessionId = '44000000-0000-4000-8000-000000000003';

      await pool.query(
        "INSERT INTO users(id, phone_e164, created_at) VALUES($1, '+77000044999', '2026-12-20T12:00:00Z')",
        [userId],
      );
      await pool.query(
        "INSERT INTO contact_verification_challenges(id, owner_user_id, phone_e164, otp_digest, created_at, expires_at) VALUES($1, $2, '+77000044998', $3, '2026-12-20T12:00:00Z', '2026-12-20T12:05:00Z')",
        [challengeId, userId, 'a'.repeat(64)],
      );
      await pool.query(
        "INSERT INTO auth_sessions(id, user_id, token_digest, created_at, expires_at) VALUES($1, $2, $3, '2026-12-20T12:00:00Z', '2027-01-19T12:00:00Z')",
        [sessionId, userId, 'b'.repeat(64)],
      );

      const beforeChallenges = (await pool.query('SELECT * FROM contact_verification_challenges')).rows;
      const beforeSessions = (await pool.query('SELECT * FROM auth_sessions')).rows;

      await apply('0044_contact_verification_protection');

      const afterChallenges = (await pool.query('SELECT * FROM contact_verification_challenges')).rows;
      expect(
        afterChallenges.map(({ failed_attempts, ...rest }) => {
          expect(failed_attempts).toBe(0);
          return rest;
        }),
      ).toEqual(beforeChallenges);
      expect((await pool.query('SELECT * FROM auth_sessions')).rows).toEqual(beforeSessions);

      await expect(
        pool.query('UPDATE contact_verification_challenges SET failed_attempts = -1 WHERE id = $1', [challengeId]),
      ).rejects.toMatchObject({ code: '23514' });

      const indexes = await pool.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes
         WHERE indexname IN (
           'contact_verification_challenges_owner_created_at',
           'contact_verification_challenges_phone_created_at',
           'auth_sessions_expires_at_idx'
         )
         ORDER BY indexname`,
      );
      expect(indexes.rows.map((r) => r.indexname)).toEqual([
        'auth_sessions_expires_at_idx',
        'contact_verification_challenges_owner_created_at',
        'contact_verification_challenges_phone_created_at',
      ]);
    });
  });
});
