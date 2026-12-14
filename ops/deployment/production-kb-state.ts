import type { Pool } from 'pg';
import { PRODUCTION_KB_PACKAGE_CURRENT, type ProductionKbPackageMetadata } from '../../src/modules/catalog/kb-import/package-metadata';

// The installed Production KB as the deployment preflight and the local-bootstrap check read it. Both compare it with the
// shared pinned metadata of the default package (PRODUCTION_KB_PACKAGE_CURRENT), so their expectations cannot drift from
// the package that `pnpm db:import:production-kb` installs.
export type ProductionKbState = {
  products: number;
  kbProducts: number;
  kbAliases: number;
  categories: number;
  installs: Array<{
    package_name: string;
    package_version: string;
    manifest_sha256: string;
    products_count: number;
    aliases_count: number;
    categories_count: number;
  }>;
};

type Queryable = Pick<Pool, 'query'>;

export async function readProductionKbState(db: Queryable): Promise<ProductionKbState> {
  const count = async (text: string) => Number((await db.query<{ n: string }>(text)).rows[0]?.n ?? 0);
  return {
    products: await count('select count(*) as n from products'),
    kbProducts: await count('select count(*) as n from products where kb_product_id is not null'),
    kbAliases: await count('select count(*) as n from product_aliases where kb_alias_id is not null'),
    categories: await count('select count(*) as n from product_categories'),
    installs: (await db.query<ProductionKbState['installs'][number]>(
      'select package_name, package_version, manifest_sha256, products_count, aliases_count, categories_count from kb_package_install',
    )).rows,
  };
}

// True when exactly the expected package is installed and fully represented in the Catalog.
export function productionKbMatches(state: ProductionKbState, expected: ProductionKbPackageMetadata = PRODUCTION_KB_PACKAGE_CURRENT) {
  const install = state.installs[0];
  const counts = expected.counts;
  return state.installs.length === 1 && install !== undefined &&
    install.package_name === expected.packageName &&
    install.package_version === expected.packageVersion &&
    install.manifest_sha256 === expected.manifestSha256 &&
    install.products_count === counts.products &&
    install.aliases_count === counts.aliases &&
    install.categories_count === counts.categories &&
    state.kbProducts === counts.products &&
    state.products >= counts.products &&
    state.kbAliases === counts.aliases &&
    state.categories === counts.categories;
}
