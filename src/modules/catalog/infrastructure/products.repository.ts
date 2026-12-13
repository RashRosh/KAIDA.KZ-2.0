import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import type { CatalogProductNames } from '../projection/localized-product-name';
import { productAliases } from '../db/product-aliases.table';
import { productCategories } from '../db/product-categories.table';
import { productCategoryLinks } from '../db/product-category-links.table';
import { productLocalizedNames } from '../db/product-localized-names.table';
import { products } from '../db/products.table';

export type ProductReadDb = Pick<Database, 'select'>;

export async function findProductCandidatesByNormalizedTerm(database: ProductReadDb, term: string) {
  const canonicalMatches = await database
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(sql`
      normalize(casefold(normalize(btrim(${products.name}), NFC) COLLATE pg_catalog.pg_unicode_fast), NFC) COLLATE pg_catalog.pg_unicode_fast
      =
      normalize(casefold(normalize(btrim(${term}), NFC) COLLATE pg_catalog.pg_unicode_fast), NFC) COLLATE pg_catalog.pg_unicode_fast
    `)
    .limit(2);

  const aliasMatches = await database
    .select({ id: products.id, name: products.name })
    .from(productAliases)
    .innerJoin(products, eq(products.id, productAliases.productId))
    .where(sql`
      normalize(casefold(normalize(btrim(${productAliases.name}), NFC) COLLATE pg_catalog.pg_unicode_fast), NFC) COLLATE pg_catalog.pg_unicode_fast
      =
      normalize(casefold(normalize(btrim(${term}), NFC) COLLATE pg_catalog.pg_unicode_fast), NFC) COLLATE pg_catalog.pg_unicode_fast
    `)
    .limit(2);

  const localizedNameMatches = await database
    .select({ id: products.id, name: products.name })
    .from(productLocalizedNames)
    .innerJoin(products, eq(products.id, productLocalizedNames.productId))
    .where(sql`
      normalize(casefold(normalize(btrim(${productLocalizedNames.name}), NFC) COLLATE pg_catalog.pg_unicode_fast), NFC) COLLATE pg_catalog.pg_unicode_fast
      =
      normalize(casefold(normalize(btrim(${term}), NFC) COLLATE pg_catalog.pg_unicode_fast), NFC) COLLATE pg_catalog.pg_unicode_fast
    `)
    .limit(2);

  return [...canonicalMatches, ...localizedNameMatches, ...aliasMatches];
}

export async function findCatalogProductById(database: ProductReadDb, id: string) {
  const rows = await database.select({ id: products.id, name: products.name }).from(products).where(eq(products.id, id)).limit(1);
  return rows[0] ?? null;
}

// B-CATNAME-LOCALE: batch-load catalog RU/KK display names for buyer-facing projections.
export async function findCatalogProductNamesByIds(
  database: ProductReadDb,
  productIds: readonly string[],
): Promise<Map<string, CatalogProductNames>> {
  const uniqueIds = [...new Set(productIds)];
  const byId = new Map<string, CatalogProductNames>();
  if (uniqueIds.length === 0) return byId;

  const baseRows = await database
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(inArray(products.id, uniqueIds));
  for (const row of baseRows) {
    byId.set(row.id, { ru: row.name, kk: null });
  }
  if (byId.size === 0) return byId;

  const localizedRows = await database
    .select({
      productId: productLocalizedNames.productId,
      locale: productLocalizedNames.locale,
      name: productLocalizedNames.name,
    })
    .from(productLocalizedNames)
    .where(inArray(productLocalizedNames.productId, [...byId.keys()]));
  for (const row of localizedRows) {
    const entry = byId.get(row.productId);
    if (!entry) continue;
    if (row.locale === 'ru') entry.ru = row.name;
    else if (row.locale === 'kk') entry.kk = row.name;
  }
  return byId;
}

// S15B-1: every catalog name, localized name and alias that contains all query words as substrings, with the product's
// name in the interface language. No ordering or LIMIT here: relevance ranking and the top-5 cut happen after the exact
// word-prefix filter (application layer), so no eligible product is lost to an early alphabetical cut.
export async function findCatalogSuggestionCandidates(
  database: Pick<Database, 'execute'>,
  words: string[],
  locale: 'ru' | 'kk',
) {
  const escape = (word: string) => word.replace(/[\\%_]/g, (character) => `\\${character}`);
  const likes = words.map((word) => sql`replace(lower(n.matched), 'ё', 'е') like ${`%${escape(word)}%`}`);
  const result = await database.execute<{ id: string; name: string; matched: string; kind: 'name' | 'alias' }>(sql`
    select p.id,
      case when ${locale} = 'kk'
        then coalesce((select pln.name from product_localized_names pln where pln.product_id = p.id and pln.locale = 'kk'), p.name)
        else p.name end as name,
      n.matched, n.kind
    from (
      select id as product_id, name as matched, 'name' as kind from products
      union all select product_id, name, 'name' from product_localized_names
      union all select product_id, name, 'alias' from product_aliases
    ) n
    inner join products p on p.id = n.product_id
    where ${sql.join(likes, sql` and `)}
  `);
  return result.rows;
}

// operator-free-title-catalog: the categories an operator may file a new Product under.
export async function listProductCategories(database: ProductReadDb) {
  return database.select({ code: productCategories.code, labelRu: productCategories.labelRu, labelKk: productCategories.labelKk })
    .from(productCategories).orderBy(asc(productCategories.labelRu), asc(productCategories.code));
}

export async function productCategoryExists(database: ProductReadDb, code: string): Promise<boolean> {
  const rows = await database.select({ code: productCategories.code }).from(productCategories).where(eq(productCategories.code, code)).limit(1);
  return rows.length === 1;
}

// operator-free-title-catalog: a Product added by an operator — no KB id, localized names not verified. The caller runs
// it inside its transaction and has already checked the normalized name for a duplicate (the unique index still guards
// a concurrent insert).
export async function insertOperatorProduct(
  database: Pick<Database, 'insert'>,
  values: { nameRu: string; nameKk: string | null; categoryCode: string; aliases: string[] },
): Promise<{ id: string }> {
  const [product] = await database.insert(products).values({ name: values.nameRu, kbProductId: null }).returning({ id: products.id });
  await database.insert(productLocalizedNames).values([
    { productId: product!.id, locale: 'ru', name: values.nameRu, verifiedAt: null },
    ...(values.nameKk ? [{ productId: product!.id, locale: 'kk', name: values.nameKk, verifiedAt: null }] : []),
  ]);
  await database.insert(productCategoryLinks).values({ productId: product!.id, categoryCode: values.categoryCode });
  if (values.aliases.length > 0) {
    await database.insert(productAliases).values(values.aliases.map((name) => ({ productId: product!.id, name, locale: null, kbAliasId: null })));
  }
  return product!;
}
