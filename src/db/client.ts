import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const DEFAULT_POOL_MAX = 15;
const MIN_POOL_MAX = 2;
const MAX_POOL_MAX = 50;

const DEFAULT_STATEMENT_TIMEOUT_MS = 15_000;
const MIN_STATEMENT_TIMEOUT_MS = 100;
const MAX_STATEMENT_TIMEOUT_MS = 600_000;

export type DatabasePoolOptions = {
  max?: number;
  statementTimeoutMs?: number;
  env?: Readonly<Record<string, string | undefined>>;
};

export function readDatabasePoolConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options?: Pick<DatabasePoolOptions, 'max' | 'statementTimeoutMs'>,
): { max: number; statementTimeoutMs: number | undefined } {
  let max = DEFAULT_POOL_MAX;
  if (options?.max !== undefined) {
    max = options.max;
  } else {
    const rawMax = (env.DATABASE_POOL_MAX ?? '').trim();
    if (/^\d+$/.test(rawMax)) {
      const parsed = Number(rawMax);
      if (Number.isInteger(parsed) && parsed >= MIN_POOL_MAX && parsed <= MAX_POOL_MAX) {
        max = parsed;
      }
    }
  }

  let statementTimeoutMs: number | undefined = DEFAULT_STATEMENT_TIMEOUT_MS;
  if (options?.statementTimeoutMs !== undefined) {
    statementTimeoutMs = options.statementTimeoutMs > 0 ? options.statementTimeoutMs : undefined;
  } else {
    const rawTimeout = (env.DATABASE_STATEMENT_TIMEOUT_MS ?? '').trim();
    if (rawTimeout === '0') {
      statementTimeoutMs = undefined;
    } else if (/^\d+$/.test(rawTimeout)) {
      const parsed = Number(rawTimeout);
      if (
        Number.isInteger(parsed)
        && parsed >= MIN_STATEMENT_TIMEOUT_MS
        && parsed <= MAX_STATEMENT_TIMEOUT_MS
      ) {
        statementTimeoutMs = parsed;
      }
    }
  }

  return { max, statementTimeoutMs };
}

export function createDatabase(connectionString: string, options?: DatabasePoolOptions) {
  const { max, statementTimeoutMs } = readDatabasePoolConfig(options?.env ?? process.env, options);
  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    allowExitOnIdle: true,
    ...(statementTimeoutMs !== undefined ? { statement_timeout: statementTimeoutMs } : {}),
  });
  pool.on('error', () => console.error('PostgreSQL pool connection error'));
  return { db: drizzle({ client: pool, schema }), pool };
}

export type Database = ReturnType<typeof createDatabase>['db'];

let connection: ReturnType<typeof createDatabase> | undefined;

export function getDatabase(): Database {
  if (!connection) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is required');
    connection = createDatabase(url);
  }
  return connection.db;
}
