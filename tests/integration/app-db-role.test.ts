import { randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import {
  provisionAppDatabaseRole,
  verifyAppDatabaseRoleLeastPrivilege,
} from '../../src/db/provision-app-role';
import { seedDatabase, seedIds } from '../../src/db/seed';
import { withMigrationTestDatabase } from './migration-test-database';

const TEST_APP_ROLE = 'kaida_app_role_it';
const INITIAL_PASSWORD = 'Ap92Lm4Qx7Vn3Rt8Kb5w';
const ROTATED_PASSWORD = 'Rt74Kp9Wm2Xz6Nv8Qc3y';

describe('PH2 least-privilege PostgreSQL runtime role (provisionAppDatabaseRole)', () => {
  it('idempotently provisions a DML-only role with sequence + trigger + LISTEN/NOTIFY support while denying DDL and rejecting superuser in preflight', async () => {
    await withMigrationTestDatabase(
      { name: 'kaida_app_db_role_test', maxConnections: 6 },
      async (migratorPool, rawDb) => {
        await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });
        const db = rawDb as Database;
        await seedDatabase(db, new Date('2026-12-20T00:00:00Z'));

        let appPool: Pool | undefined;
        try {
          // 1. Provision once, then re-run with a rotated password to prove idempotence.
          await provisionAppDatabaseRole(migratorPool, {
            appUser: TEST_APP_ROLE,
            appPassword: INITIAL_PASSWORD,
          });
          await provisionAppDatabaseRole(migratorPool, {
            appUser: TEST_APP_ROLE,
            appPassword: ROTATED_PASSWORD,
          });

          // 2. Online preflight helper must reject the superuser/migrator pool itself.
          const migratorFinding = await verifyAppDatabaseRoleLeastPrivilege(migratorPool);
          expect(migratorFinding.level).toBe('error');
          expect(migratorFinding.code).toBe('app-db-role');

          // 3. Connect as the provisioned runtime role using the rotated password.
          const base = new URL(process.env.DATABASE_URL!);
          base.username = TEST_APP_ROLE;
          base.password = ROTATED_PASSWORD;
          base.pathname = '/kaida_app_db_role_test';
          appPool = new Pool({ connectionString: base.toString(), max: 3 });

          const appFinding = await verifyAppDatabaseRoleLeastPrivilege(appPool);
          expect(appFinding.level).toBe('info');
          expect(appFinding.code).toBe('app-db-role');

          const roleAttrs = await appPool.query<{
            rolsuper: boolean;
            rolbypassrls: boolean;
            rolcreatedb: boolean;
            rolcreaterole: boolean;
            rolreplication: boolean;
            can_create_public: boolean;
          }>(`
            SELECT
              r.rolsuper,
              r.rolbypassrls,
              r.rolcreatedb,
              r.rolcreaterole,
              r.rolreplication,
              has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public
            FROM pg_roles r
            WHERE r.rolname = current_user
          `);
          expect(roleAttrs.rows[0]).toEqual({
            rolsuper: false,
            rolbypassrls: false,
            rolcreatedb: false,
            rolcreaterole: false,
            rolreplication: false,
            can_create_public: false,
          });

          // 4. Runtime DML + triggers + LISTEN/NOTIFY succeed under the least-privilege role.
          const listener = await appPool.connect();
          try {
            const notified = new Promise<string>((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('Timed out waiting for kaida_public_photos NOTIFY')), 5_000);
              listener.once('notification', (msg) => {
                clearTimeout(timer);
                resolve(msg.channel);
              });
            });
            await listener.query('LISTEN kaida_public_photos');

            // Updating an offer status fires `offers_notify_public_photos` trigger -> pg_notify('kaida_public_photos', '').
            const deactivated = await appPool.query(
              "UPDATE offers SET status = 'inactive' WHERE id = $1 RETURNING id",
              [seedIds.lambOffer],
            );
            expect(deactivated.rowCount).toBe(1);
            await appPool.query(
              "UPDATE offers SET status = 'active' WHERE id = $1",
              [seedIds.lambOffer],
            );
            expect(await notified).toBe('kaida_public_photos');
            await listener.query('UNLISTEN *');
          } finally {
            listener.release();
          }

          // INSERT + SELECT + DELETE on an application table succeed.
          const eventId = randomUUID();
          await appPool.query(
            `INSERT INTO search_events (id, occurred_at, entry, query_normalized, resolution, result_count, origin)
             VALUES ($1, '2026-12-20T10:00:00Z', 'submit', 'баранина', 'resolved', 1, 'test')`,
            [eventId],
          );
          const selected = await appPool.query('SELECT id FROM search_events WHERE id = $1', [eventId]);
          expect(selected.rowCount).toBe(1);
          const deleted = await appPool.query('DELETE FROM search_events WHERE id = $1', [eventId]);
          expect(deleted.rowCount).toBe(1);

          // 5. DDL and TRUNCATE are strictly denied with PostgreSQL 42501 (insufficient_privilege).
          await expect(appPool.query('CREATE TABLE evil_runtime_table (id int)')).rejects.toMatchObject({ code: '42501' });
          await expect(appPool.query('DROP TABLE search_events')).rejects.toMatchObject({ code: '42501' });
          await expect(appPool.query('ALTER TABLE users ADD COLUMN evil_col text')).rejects.toMatchObject({ code: '42501' });
          await expect(appPool.query('TRUNCATE TABLE search_events')).rejects.toMatchObject({ code: '42501' });

          // 5b. admin_role_audit_log is strictly append-only (SELECT + INSERT allowed; UPDATE, DELETE, TRUNCATE denied with 42501).
          const insertedAudit = await appPool.query<{ id: string }>(
            `INSERT INTO admin_role_audit_log (action, reason)
             VALUES ('test_mode_enable', 'app_role_append_only_probe')
             RETURNING id`,
          );
          expect(insertedAudit.rowCount).toBe(1);
          const auditId = insertedAudit.rows[0]!.id;
          const selectedAudit = await appPool.query('SELECT id FROM admin_role_audit_log WHERE id = $1', [auditId]);
          expect(selectedAudit.rowCount).toBe(1);
          await expect(
            appPool.query("UPDATE admin_role_audit_log SET reason = 'tampered' WHERE id = $1", [auditId]),
          ).rejects.toMatchObject({ code: '42501' });
          await expect(
            appPool.query('DELETE FROM admin_role_audit_log WHERE id = $1', [auditId]),
          ).rejects.toMatchObject({ code: '42501' });
          await expect(
            appPool.query('TRUNCATE TABLE admin_role_audit_log'),
          ).rejects.toMatchObject({ code: '42501' });

          // 6. Default privileges: future tables & bigserial sequences created by migrator are immediately usable for DML, not DDL.
          await migratorPool.query('CREATE TABLE future_migration_probe (id bigserial PRIMARY KEY, label text NOT NULL)');
          const futureInsert = await appPool.query<{ id: string }>(
            "INSERT INTO future_migration_probe (label) VALUES ('ok') RETURNING id",
          );
          expect(Number(futureInsert.rows[0]?.id)).toBe(1);
          await expect(appPool.query('DROP TABLE future_migration_probe')).rejects.toMatchObject({ code: '42501' });
        } finally {
          if (appPool) {
            await appPool.end();
          }
          await migratorPool.query(`DROP OWNED BY "${TEST_APP_ROLE}"`).catch(() => undefined);
          await migratorPool.query(`DROP ROLE IF EXISTS "${TEST_APP_ROLE}"`).catch(() => undefined);
        }
      },
    );
  });
});
