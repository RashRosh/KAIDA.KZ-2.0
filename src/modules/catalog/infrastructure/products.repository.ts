import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { foldSuggestionPhonetic, FUZZY_MIN_WORD_LENGTH } from '../application/rank-suggestions';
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

const escapeLike = (word: string) => word.replace(/[\\%_]/g, (character) => `\\${character}`);

const FUZZY_CANDIDATE_LIMIT = 150;
const FUZZY_TRGM_MIN_SIMILARITY = 0.28;

export type CatalogSuggestionRow = {
  id: string;
  name: string;
  matched: string;
  kind: 'name' | 'alias';
};

// S15B-1 + B-FUZZY-SUGGEST (Pass 1): every catalog name, localized name and alias that contains all query words (or
// their verified word forms when supplied) as substrings, with the product's name in the interface language. No ordering
// or LIMIT here: relevance ranking and the top-5 cut happen in the application layer so no eligible product is lost.
export async function findCatalogSuggestionCandidates(
  database: Pick<Database, 'execute'>,
  words: string[],
  locale: 'ru' | 'kk',
  options?: { wordForms?: ReadonlyMap<string, readonly string[]> },
): Promise<CatalogSuggestionRow[]> {
  const likes = words.map((word) => {
    const forms = options?.wordForms?.get(word);
    if (!forms || forms.length === 0) {
      return sql`replace(lower(n.matched), 'ё', 'е') like ${`%${escapeLike(word)}%`}`;
    }
    const patterns = [...new Set([word, ...forms])].map((form) => `%${escapeLike(form)}%`);
    return sql`replace(lower(n.matched), 'ё', 'е') like any(array[${sql.join(patterns.map((pattern) => sql`${pattern}`), sql`, `)}])`;
  });
  const result = await database.execute<CatalogSuggestionRow>(sql`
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

// B-FUZZY-SUGGEST (Pass 2): bounded pg_trgm recall over phonetic/KK-folded catalog strings (~3 940 rows on KB v2, 0
// migrations). Exact weighted edit-distance and false-positive guards run in the application ranker afterward.
export async function findCatalogFuzzySuggestionCandidates(
  database: Pick<Database, 'execute'>,
  words: string[],
  locale: 'ru' | 'kk',
  options?: { wordForms?: ReadonlyMap<string, readonly string[]>; limit?: number },
): Promise<CatalogSuggestionRow[]> {
  const limit = options?.limit ?? FUZZY_CANDIDATE_LIMIT;
  const wordPredicates = words.map((word) => {
    const folded = foldSuggestionPhonetic(word);
    const likePattern = `%${escapeLike(folded)}%`;
    const forms = options?.wordForms?.get(word);
    const formPatterns = forms && forms.length > 0
      ? [...new Set(forms.map((form) => `%${escapeLike(foldSuggestionPhonetic(form))}%`))]
      : null;

    if (word.length < FUZZY_MIN_WORD_LENGTH) {
      if (formPatterns) {
        return sql`(f.folded like ${likePattern} or f.folded like any(array[${sql.join(formPatterns.map((p) => sql`${p}`), sql`, `)}]))`;
      }
      return sql`f.folded like ${likePattern}`;
    }

    if (formPatterns) {
      return sql`(f.folded like ${likePattern} or f.folded like any(array[${sql.join(formPatterns.map((p) => sql`${p}`), sql`, `)}]) or word_similarity(${folded}, f.folded) >= ${FUZZY_TRGM_MIN_SIMILARITY})`;
    }
    return sql`(f.folded like ${likePattern} or word_similarity(${folded}, f.folded) >= ${FUZZY_TRGM_MIN_SIMILARITY})`;
  });

  const similarityTerms = words.map((word) => sql`word_similarity(${foldSuggestionPhonetic(word)}, f.folded)`);
  const scoreExpression = sql.join(similarityTerms, sql` + `);

  const result = await database.execute<CatalogSuggestionRow>(sql`
    with raw_names as (
      select id as product_id, name as matched, 'name'::text as kind from products
      union all select product_id, name, 'name'::text from product_localized_names
      union all select product_id, name, 'alias'::text from product_aliases
    ),
    top_candidates as (
      select r.product_id, r.matched, r.kind
      from raw_names r
      cross join lateral (
        select translate(replace(lower(r.matched), 'ё', 'е'), 'әғқңөұүһіоеый', 'агкнауухиаиии') as folded
      ) f
      where ${sql.join(wordPredicates, sql` and `)}
      order by (${scoreExpression}) desc, length(r.matched) asc, r.product_id asc
      limit ${limit}
    )
    select p.id,
      case when ${locale} = 'kk'
        then coalesce((select pln.name from product_localized_names pln where pln.product_id = p.id and pln.locale = 'kk'), p.name)
        else p.name end as name,
      t.matched, t.kind
    from top_candidates t
    inner join products p on p.id = t.product_id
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
