import { escapeIdentifier, escapeLiteral, type Pool } from 'pg';

export type AppRoleFinding = {
  level: 'error' | 'info';
  code: 'app-db-role';
  message: string;
};

const ROLE_NAME_PATTERN = /^[a-z][a-z0-9_]{2,62}$/;
const PASSWORD_PATTERN = /^[A-Za-z0-9]{16,}$/;
const FORBIDDEN_APP_ROLES = new Set(['postgres', 'kaida', 'kaida_test']);

export function isValidAppDbUser(value: string | undefined): value is string {
  return Boolean(value && ROLE_NAME_PATTERN.test(value) && !FORBIDDEN_APP_ROLES.has(value));
}

export function isValidAppDbPassword(value: string | undefined): value is string {
  return Boolean(value && PASSWORD_PATTERN.test(value));
}

export type ProvisionAppDatabaseRoleOptions = {
  appUser: string;
  appPassword: string;
  migratorUser?: string;
  migratorPassword?: string;
};

export async function provisionAppDatabaseRole(
  migratorPool: Pool,
  options: ProvisionAppDatabaseRoleOptions,
): Promise<{ appUser: string; database: string }> {
  const { appUser, appPassword, migratorUser, migratorPassword } = options;

  if (!isValidAppDbUser(appUser)) {
    throw new Error(
      'KAIDA_APP_DB_USER must be 3..63 lowercase letters, digits and underscores, and must not be postgres or a development role.',
    );
  }
  if (!isValidAppDbPassword(appPassword)) {
    throw new Error('KAIDA_APP_DB_PASSWORD must be at least 16 letters or digits.');
  }
  if (migratorUser && appUser === migratorUser) {
    throw new Error('KAIDA_APP_DB_USER must differ from KAIDA_DB_USER.');
  }
  if (migratorPassword && appPassword === migratorPassword) {
    throw new Error('KAIDA_APP_DB_PASSWORD must differ from KAIDA_DB_PASSWORD.');
  }

  const client = await migratorPool.connect();
  try {
    const context = await client.query<{
      migrator: string;
      database: string;
      rolsuper: boolean;
    }>(`
      SELECT
        current_user AS migrator,
        current_database() AS database,
        r.rolsuper
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);
    const row = context.rows[0];
    if (!row) {
      throw new Error('Could not inspect current migrator database role.');
    }
    if (appUser === row.migrator) {
      throw new Error('KAIDA_APP_DB_USER must differ from the connected migrator role.');
    }

    const quotedAppUser = escapeIdentifier(appUser);
    const quotedMigrator = escapeIdentifier(row.migrator);
    const quotedDatabase = escapeIdentifier(row.database);
    const escapedPassword = escapeLiteral(appPassword);

    await client.query('BEGIN');
    try {
      if (row.rolsuper) {
        await client.query("SET LOCAL log_statement = 'none'");
      }

      const existing = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appUser]);
      const attributes =
        'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS';
      if (existing.rowCount && existing.rowCount > 0) {
        await client.query(`ALTER ROLE ${quotedAppUser} WITH ${attributes} PASSWORD ${escapedPassword}`);
      } else {
        await client.query(`CREATE ROLE ${quotedAppUser} WITH ${attributes} PASSWORD ${escapedPassword}`);
      }

      await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
      await client.query(`REVOKE CREATE ON SCHEMA public FROM ${quotedAppUser}`);
      await client.query(`REVOKE ALL ON DATABASE ${quotedDatabase} FROM ${quotedAppUser}`);

      await client.query(`GRANT CONNECT ON DATABASE ${quotedDatabase} TO ${quotedAppUser}`);
      await client.query(`GRANT USAGE ON SCHEMA public TO ${quotedAppUser}`);

      await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${quotedAppUser}`);
      await client.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quotedAppUser}`,
      );

      // Admin security audit log is strictly append-only for the runtime application role.
      const auditTable = await client.query<{ exists: boolean }>(
        "SELECT to_regclass('public.admin_role_audit_log') IS NOT NULL AS exists",
      );
      if (auditTable.rows[0]?.exists) {
        await client.query(
          `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.admin_role_audit_log FROM ${quotedAppUser}`,
        );
        await client.query(
          `GRANT SELECT, INSERT ON TABLE public.admin_role_audit_log TO ${quotedAppUser}`,
        );
      }

      await client.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${quotedAppUser}`);
      await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${quotedAppUser}`);

      await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${quotedAppUser}`);

      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${quotedMigrator} IN SCHEMA public REVOKE ALL ON TABLES FROM ${quotedAppUser}`,
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${quotedMigrator} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quotedAppUser}`,
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${quotedMigrator} IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${quotedAppUser}`,
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${quotedMigrator} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${quotedAppUser}`,
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${quotedMigrator} IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${quotedAppUser}`,
      );

      await client.query('COMMIT');
      return { appUser, database: row.database };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  } finally {
    client.release();
  }
}

export async function verifyAppDatabaseRoleLeastPrivilege(appPool: Pool): Promise<AppRoleFinding> {
  const result = await appPool.query<{
    rolname: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    rolreplication: boolean;
    has_public_usage: boolean;
    has_public_create: boolean;
  }>(`
    SELECT
      r.rolname,
      r.rolsuper,
      r.rolbypassrls,
      r.rolcreatedb,
      r.rolcreaterole,
      r.rolreplication,
      has_schema_privilege(current_user, 'public', 'USAGE') AS has_public_usage,
      has_schema_privilege(current_user, 'public', 'CREATE') AS has_public_create
    FROM pg_roles r
    WHERE r.rolname = current_user
  `);

  const row = result.rows[0];
  if (
    !row
    || FORBIDDEN_APP_ROLES.has(row.rolname)
    || row.rolsuper
    || row.rolbypassrls
    || row.rolcreatedb
    || row.rolcreaterole
    || row.rolreplication
    || !row.has_public_usage
    || row.has_public_create
  ) {
    return {
      level: 'error',
      code: 'app-db-role',
      message:
        'Application database role does not satisfy least-privilege requirements (must be a non-superuser DML-only role without CREATE on schema public).',
    };
  }

  const auditTable = await appPool.query<{ exists: boolean }>(
    "SELECT to_regclass('public.admin_role_audit_log') IS NOT NULL AS exists",
  );
  if (auditTable.rows[0]?.exists) {
    const auditPrivs = await appPool.query<{
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
      can_truncate: boolean;
    }>(`
      SELECT
        has_table_privilege(current_user, 'public.admin_role_audit_log', 'SELECT') AS can_select,
        has_table_privilege(current_user, 'public.admin_role_audit_log', 'INSERT') AS can_insert,
        has_table_privilege(current_user, 'public.admin_role_audit_log', 'UPDATE') AS can_update,
        has_table_privilege(current_user, 'public.admin_role_audit_log', 'DELETE') AS can_delete,
        has_table_privilege(current_user, 'public.admin_role_audit_log', 'TRUNCATE') AS can_truncate
    `);
    const priv = auditPrivs.rows[0];
    if (
      !priv
      || !priv.can_select
      || !priv.can_insert
      || priv.can_update
      || priv.can_delete
      || priv.can_truncate
    ) {
      return {
        level: 'error',
        code: 'app-db-role',
        message:
          'Application database role must hold strictly append-only privileges (SELECT, INSERT only; no UPDATE, DELETE, or TRUNCATE) on public.admin_role_audit_log.',
      };
    }
  }

  return {
    level: 'info',
    code: 'app-db-role',
    message:
      'Application database role satisfies least-privilege checks (DML-only, append-only admin audit log, no DDL or superuser privileges).',
  };
}
