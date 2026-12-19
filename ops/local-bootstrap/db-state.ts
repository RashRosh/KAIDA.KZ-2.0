import type { Pool } from 'pg';
import { PRODUCTION_KB_PACKAGE_CURRENT } from '../../src/modules/catalog/kb-import/package-metadata';
import { productionKbMatches, readProductionKbState } from '../deployment/production-kb-state';

// R1: explicit database-state checks for the two bootstrap modes (docs/ops/LOCAL_BOOTSTRAP.md). Read-only.
//   clean — migrations + Production KB import only: the catalog is installed and every business-data table is empty.
//   demo  — migrations, then `pnpm db:seed`, then the KB import (this order only): the fictional demo records exist.
// Catalog tables are the Production KB content; `kb_package_install` is the importer's own technical record.
// The expected counts come from the shared pinned metadata of the default package (PRODUCTION_KB_PACKAGE_CURRENT).
const CATALOG_TABLES = ['products', 'product_aliases', 'product_localized_names', 'product_categories', 'product_category_links'];
const TECHNICAL_TABLES = ['kb_package_install'];
// Static runtime dictionary data, not business data: `pnpm db:migrate` syncs the word-form dictionary into it
// (src/cli/sync-word-forms.ts), so a clean database holds it right after the migrate step. The KAIDA market
// directory `markets` is reference data of the same kind: migration 0041 seeds it (B-MARKET-TEXT).
const RUNTIME_DICTIONARY_TABLES = ['word_form_groups', 'markets'];

export type DbStateMode = 'clean' | 'demo';

type Queryable = Pick<Pool, 'query'>;

// Prints PASS/FAIL lines through `log` and returns the failed checks (empty when the state is as expected).
export async function checkDbState(db: Queryable, mode: DbStateMode, log: (line: string) => void = console.log): Promise<string[]> {
  const failures: string[] = [];
  const expect = (ok: boolean, message: string) => {
    log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
    if (!ok) failures.push(message);
  };
  const tables = (await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name",
  )).rows.map((row) => row.table_name);
  const counts = new Map<string, number>();
  for (const table of tables) counts.set(table, Number((await db.query(`SELECT count(*) AS n FROM public."${table}"`)).rows[0].n));
  log(`Tables in public: ${tables.length}`);
  for (const table of tables) log(`  ${table.padEnd(40)} ${counts.get(table)}`);
  const migrations = Number((await db.query('SELECT count(*) AS n FROM drizzle.__drizzle_migrations')).rows[0].n);
  log(`Applied migrations (drizzle metadata, exempt): ${migrations}`);

  const kb = PRODUCTION_KB_PACKAGE_CURRENT.counts;
  const state = await readProductionKbState(db);
  expect(state.categories === kb.categories, `categories = ${kb.categories} (found ${state.categories})`);
  expect((counts.get('product_aliases') ?? 0) >= kb.aliases, `aliases >= ${kb.aliases} (found ${counts.get('product_aliases')})`);
  expect((counts.get('kb_package_install') ?? 0) === 1, 'Production KB install record present (1 technical row)');
  expect(productionKbMatches(state), `Production KB ${PRODUCTION_KB_PACKAGE_CURRENT.packageName} installed and fully represented`);

  if (mode === 'clean') {
    expect(counts.get('products') === kb.products, `products = ${kb.products} (found ${counts.get('products')})`);
    expect(counts.get('product_aliases') === kb.aliases, `aliases = ${kb.aliases} (found ${counts.get('product_aliases')})`);
    const business = tables.filter((table) => !CATALOG_TABLES.includes(table) && !TECHNICAL_TABLES.includes(table) && !RUNTIME_DICTIONARY_TABLES.includes(table));
    const filled = business.filter((table) => (counts.get(table) ?? 0) > 0);
    expect(filled.length === 0, `all ${business.length} business-data tables are empty${filled.length ? ` (not empty: ${filled.join(', ')})` : ''}`);
  } else {
    // Order matters: the seed runs BEFORE the KB import, which adopts the seed Products by name (no duplicates).
    expect(counts.get('products') === kb.products, `products = ${kb.products}, seed Products adopted by the KB import (found ${counts.get('products')})`);
    expect((counts.get('sellers') ?? 0) === 1 && (counts.get('locations') ?? 0) === 1, 'demo seller and point present');
    expect((counts.get('offers') ?? 0) === 2, 'two demo offers present');
    const duplicates = (await db.query<{ name: string; n: string }>(
      'SELECT lower(name) AS name, count(*) AS n FROM products GROUP BY lower(name) HAVING count(*) > 1 ORDER BY 1',
    )).rows;
    log(duplicates.length === 0
      ? 'INFO  no duplicate canonical product names between seed and Production KB'
      : `INFO  duplicate canonical product names (seed vs KB): ${duplicates.map((row) => `${row.name} x${row.n}`).join(', ')}`);
  }
  return failures;
}
