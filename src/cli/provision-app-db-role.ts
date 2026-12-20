import 'dotenv/config';
import { Pool } from 'pg';
import { provisionAppDatabaseRole } from '../db/provision-app-role';

async function main(): Promise<void> {
  const migratorUrl = process.env.MIGRATOR_DATABASE_URL || process.env.DATABASE_URL;
  if (!migratorUrl) {
    throw new Error('MIGRATOR_DATABASE_URL or DATABASE_URL is required.');
  }
  const appUser = (process.env.KAIDA_APP_DB_USER ?? '').trim();
  const appPassword = process.env.KAIDA_APP_DB_PASSWORD ?? '';
  if (!appUser) {
    throw new Error('KAIDA_APP_DB_USER is required.');
  }
  if (!appPassword) {
    throw new Error('KAIDA_APP_DB_PASSWORD is required.');
  }

  let migratorUser = process.env.KAIDA_DB_USER;
  let migratorPassword = process.env.KAIDA_DB_PASSWORD;
  try {
    const parsed = new URL(migratorUrl);
    migratorUser = migratorUser || decodeURIComponent(parsed.username) || undefined;
    migratorPassword = migratorPassword || decodeURIComponent(parsed.password) || undefined;
  } catch {
    throw new Error('Migrator database URL is invalid.');
  }

  const pool = new Pool({ connectionString: migratorUrl, max: 2 });
  try {
    const provisioned = await provisionAppDatabaseRole(pool, {
      appUser,
      appPassword,
      migratorUser,
      migratorPassword,
    });
    console.log(
      `Application database role ${provisioned.appUser} provisioned on ${provisioned.database} (DML-only, no DDL or superuser privileges).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Provisioning application database role failed.');
  process.exitCode = 1;
});
