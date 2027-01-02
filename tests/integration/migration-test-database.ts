import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { setTimeout as wait } from 'node:timers/promises';
import { testDatabaseUrl } from './database';

type MigrationDatabase = ReturnType<typeof drizzle>;

type MigrationTestDatabaseOptions = {
  name: string;
  maxConnections?: number;
};

function quoteTestDatabaseName(name: string) {
  if (!/^kaida_[a-z0-9_]+_test$/.test(name)) {
    throw new Error(`Unsafe migration test database name: ${name}`);
  }
  return `"${name}"`;
}

async function closeTargetPool(pool: Pool, admin: Pool, name: string) {
  const expectedRemovals = pool.totalCount;
  let removed = 0;
  let resolveRemoved: (() => void) | undefined;
  const removedPromise = expectedRemovals === 0
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        resolveRemoved = resolve;
      });

  const onRemove = () => {
    removed += 1;
    if (removed === expectedRemovals) resolveRemoved?.();
  };

  if (expectedRemovals > 0) pool.on('remove', onRemove);
  try {
    await pool.end();
    await removedPromise;
  } finally {
    if (expectedRemovals > 0) pool.off('remove', onRemove);
  }

  // Client socket closure can precede PostgreSQL observing the disconnect. Await
  // that bounded teardown, retaining the zero-connection assertion and normal DROP.
  let remainingCount: string | undefined;
  for (let attempt = 0; attempt < 21; attempt++) {
    const remaining = await admin.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM pg_stat_activity WHERE datname = $1',
      [name],
    );
    remainingCount = remaining.rows[0]?.count;
    if (remainingCount === '0') return;
    if (attempt < 20) await wait(100);
  }
  if (remainingCount !== '0') {
    throw new Error(
      `Migration test target ${name} still has active connections after pool shutdown: ${remainingCount ?? 'unknown'}`,
    );
  }
}

export async function withMigrationTestDatabase<T>(
  options: MigrationTestDatabaseOptions,
  run: (pool: Pool, db: MigrationDatabase) => Promise<T>,
): Promise<T> {
  const guardedUrl = testDatabaseUrl();
  const name = options.name;
  const quotedName = quoteTestDatabaseName(name);
  const developmentUrl = new URL(process.env.DATABASE_URL!);

  if (decodeURIComponent(developmentUrl.pathname) === `/${name}`) {
    throw new Error(`Development database must never be migration test target ${name}`);
  }

  const admin = new Pool({ connectionString: guardedUrl, max: 1 });
  let target: Pool | undefined;

  try {
    const version = Number(
      (await admin.query("SELECT current_setting('server_version_num')::int AS version")).rows[0].version,
    );
    if (version < 180000 || version >= 190000) {
      throw new Error('Migration upgrade tests require PostgreSQL 18');
    }

    // Recovery from a previously aborted test run. No current target pool exists yet.
    await admin.query(`DROP DATABASE IF EXISTS ${quotedName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${quotedName}`);

    const targetUrl = new URL(guardedUrl);
    targetUrl.pathname = `/${name}`;
    if (decodeURIComponent(targetUrl.pathname) !== `/${name}`) {
      throw new Error(`Unsafe migration test database target: ${name}`);
    }

    target = new Pool({
      connectionString: targetUrl.toString(),
      max: options.maxConnections ?? 4,
    });

    return await run(target, drizzle({ client: target }));
  } finally {
    if (target) await closeTargetPool(target, admin, name);
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${quotedName}`);
    } finally {
      await admin.end();
    }
  }
}

// offer-price-unit (0013) replaces legacy free-text price_unit with a structured code plus custom value.
// Older upgrade tests compare full rows, so they state the expected mapping explicitly through this helper.
export function withStructuredPriceUnit<T extends Record<string, unknown>>(legacyRow: T, code: string | null, value: string | null = null) {
  const { price_unit: _legacy, ...rest } = legacyRow;
  void _legacy;
  return { ...rest, price_unit_code: code, price_unit_value: value };
}

// wholesale-price (0032): an upgraded row has no wholesale line.
export const NO_WHOLESALE_COLUMNS = {
  wholesale_price_amount: null,
  wholesale_batch_count: null,
  wholesale_container: null,
  wholesale_container_text: null,
  wholesale_per_container: null,
};

// perf-search-geo (0038): an upgraded Offer without photos, operator removal or synced word forms.
export const PERF_SEARCH_GEO_COLUMNS = {
  cover_photo_id: null,
  is_operator_removed: false,
  search_groups: [] as string[],
};

// seller-archive (0043): an upgraded Offer is not deleted.
export const SELLER_ARCHIVE_COLUMNS = {
  deleted_at: null,
  deleted_reason: null,
};

// admin-rbac-test-mode (0047): an upgraded seller/location/offer/photo is not part of a test seed batch.
export const TEST_MODE_BATCH_COLUMNS = {
  test_batch_id: null,
};

// admin-rbac-test-mode (0047): an upgraded auth_sessions row has no separate step-up timestamp yet.
export const ADMIN_RBAC_SESSION_COLUMNS = {
  step_up_verified_at: null,
};

// seller-showcase-editor (0016): an upgraded Offer takes its catalog name as the title and becomes its own card.
export function withShowcaseCardOffer<T extends Record<string, unknown>>(row: T, title: string) {
  return {
    ...row,
    title,
    title_search: title.toLocaleLowerCase('ru').replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' '),
    card_id: row.id,
    price_own: false,
    pack_amount: null,
    pack_unit: null,
    ...NO_WHOLESALE_COLUMNS,
    ...PERF_SEARCH_GEO_COLUMNS,
    ...SELLER_ARCHIVE_COLUMNS,
    ...TEST_MODE_BATCH_COLUMNS,
  };
}

// An upgraded ChangeSet item takes the catalog name and the card of the Offer it created or targets.
export function withShowcaseCardItem<T extends Record<string, unknown>>(row: T, title: string, cardId: string) {
  return { ...row, title, card_id: cardId, price_own: false, pack_amount: null, pack_unit: null, ...NO_WHOLESALE_COLUMNS };
}
