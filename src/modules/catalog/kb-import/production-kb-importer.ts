import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { kbPackageInstall, productAliases, productCategories, productCategoryLinks, productLocalizedNames, products } from '../../../db/schema';
import { PRODUCTION_KB_PACKAGE_CURRENT, PRODUCTION_KB_PACKAGE_V1, PRODUCTION_KB_PACKAGES, type ProductionKbPackageMetadata } from './package-metadata';

export class ProductionKbImportError extends Error {}

type Locale = 'ru' | 'kk';

type Manifest = {
  package_name: string;
  package_version: string;
  package_schema_version: number;
  // v1 names its source source_checkpoint_tag / source_commit_sha; v2 names the same v1 source base_source_*.
  source_checkpoint_tag?: string;
  source_commit_sha?: string;
  base_source_checkpoint_tag?: string;
  base_source_commit_sha?: string;
  file_hashes: Record<string, string>;
  counts: { exported_products: number; exported_aliases: number; categories: number };
};

type PackageProduct = {
  product_id: string;
  canonical_name_ru: string;
  canonical_name_kk: string;
  category_code: string;
  category_ru: string;
  category_kk: string;
};

type PackageAlias = {
  alias_id: string;
  product_id: string;
  alias: string;
  language: Locale;
};

type PackageCategory = { category_code: string; category_ru: string; category_kk: string };

type LoadedPackage = {
  metadata: ProductionKbPackageMetadata;
  manifest: Manifest;
  products: PackageProduct[];
  aliases: PackageAlias[];
  categories: PackageCategory[];
};

export type ProductionKbImportResult = {
  products: number;
  aliases: number;
  categories: number;
  adoptedProducts: number;
  createdProducts: number;
};

const defaultPackageDir = fileURLToPath(new URL('../kb-package/v2/', import.meta.url));
const requiredFiles = ['products.csv', 'aliases.csv', 'categories.csv', 'CONTRACT.md', 'manifest.json'] as const;

function fail(message: string): never {
  throw new ProductionKbImportError(message);
}

function sha256(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.replace(/\r$/, ''));
    rows.push(row);
  }
  if (rows.length === 0) return [];
  const [headers, ...data] = rows;
  if (!headers) return [];
  return data.filter((values) => values.some((value) => value !== '')).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}

function requireString(row: Record<string, string>, field: string) {
  const value = row[field]?.trim();
  if (!value) fail(`Package row missing ${field}`);
  return value;
}

function productFrom(row: Record<string, string>): PackageProduct {
  const product = {
    product_id: requireString(row, 'product_id'),
    canonical_name_ru: requireString(row, 'canonical_name_ru'),
    canonical_name_kk: requireString(row, 'canonical_name_kk'),
    category_code: requireString(row, 'category_code'),
    category_ru: requireString(row, 'category_ru'),
    category_kk: requireString(row, 'category_kk'),
  };
  if (!/^KAIDA-P[0-9]{4}$/.test(product.product_id)) fail(`Invalid product_id ${product.product_id}`);
  return product;
}

function aliasFrom(row: Record<string, string>): PackageAlias {
  const rawLanguage = requireString(row, 'language');
  if (rawLanguage !== 'ru' && rawLanguage !== 'kk') fail(`Unsupported alias language ${rawLanguage}`);
  const language: Locale = rawLanguage;
  const alias = {
    alias_id: requireString(row, 'alias_id'),
    product_id: requireString(row, 'product_id'),
    alias: requireString(row, 'alias'),
    language,
  };
  if (!/^A-[0-9]{5}$/.test(alias.alias_id)) fail(`Invalid alias_id ${alias.alias_id}`);
  return alias;
}

function categoryFrom(row: Record<string, string>): PackageCategory {
  const category = {
    category_code: requireString(row, 'category_code'),
    category_ru: requireString(row, 'category_ru'),
    category_kk: requireString(row, 'category_kk'),
  };
  if (!/^[A-Z0-9_]+$/.test(category.category_code)) fail(`Invalid category_code ${category.category_code}`);
  return category;
}

function assertUnique(values: string[], label: string) {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) fail(`Duplicate ${label}: ${value}`);
    seen.add(value);
  }
}

type PackageFile = typeof requiredFiles[number];

async function readPackageFile(packageDir: string, name: PackageFile) {
  return await readFile(join(packageDir, name));
}

// The pinned metadata is the trust anchor: given explicitly it must match; otherwise the exact manifest bytes must be one of
// the pinned packages (PRODUCTION_KB_PACKAGES). Any other manifest — tampered, corrupted or unknown — is rejected here.
export async function loadProductionKbPackage(
  packageDir = defaultPackageDir,
  pinned?: ProductionKbPackageMetadata,
): Promise<LoadedPackage> {
  let manifestBytes: Buffer;
  try {
    manifestBytes = await readPackageFile(packageDir, 'manifest.json');
  } catch {
    fail('Production KB manifest is missing');
  }
  const manifestSha = sha256(manifestBytes);
  const metadata = pinned ?? (packageDir === defaultPackageDir
    ? PRODUCTION_KB_PACKAGE_CURRENT
    : PRODUCTION_KB_PACKAGES.find((candidate) => candidate.manifestSha256 === manifestSha));
  if (!metadata || manifestSha !== metadata.manifestSha256) {
    fail(`Production KB manifest SHA mismatch: ${manifestSha}`);
  }

  let manifest: Manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8')) as Manifest;
  } catch {
    fail('Production KB manifest is not valid JSON');
  }

  if (
    manifest.package_name !== metadata.packageName ||
    manifest.package_version !== metadata.packageVersion ||
    manifest.package_schema_version !== metadata.packageSchemaVersion ||
    (manifest.source_checkpoint_tag ?? manifest.base_source_checkpoint_tag) !== metadata.sourceCheckpointTag ||
    (manifest.source_commit_sha ?? manifest.base_source_commit_sha) !== metadata.sourceCommitSha
  ) fail('Production KB manifest identity mismatch');

  // Each file is read exactly once: the CSV rows are parsed from the same bytes whose hash was verified (no second read).
  const verified = new Map<PackageFile, Buffer>();
  for (const file of requiredFiles) {
    if (file === 'manifest.json') continue;
    const expected = manifest.file_hashes?.[file];
    if (!expected) fail(`Production KB manifest missing hash for ${file}`);
    let bytes: Buffer;
    try {
      bytes = await readPackageFile(packageDir, file);
    } catch {
      fail(`Production KB file is missing: ${file}`);
    }
    if (sha256(bytes) !== expected) fail(`Production KB file hash mismatch for ${file}`);
    verified.set(file, bytes);
  }
  const verifiedText = (file: PackageFile) => {
    const bytes = verified.get(file);
    if (!bytes) fail(`Production KB file was not verified: ${file}`);
    return bytes.toString('utf8');
  };

  const packageProducts = parseCsv(verifiedText('products.csv')).map(productFrom);
  const packageAliases = parseCsv(verifiedText('aliases.csv')).map(aliasFrom);
  const packageCategories = parseCsv(verifiedText('categories.csv')).map(categoryFrom);

  if (packageProducts.length !== metadata.counts.products || manifest.counts.exported_products !== packageProducts.length) fail('Production KB product count mismatch');
  if (packageAliases.length !== metadata.counts.aliases || manifest.counts.exported_aliases !== packageAliases.length) fail('Production KB alias count mismatch');
  if (packageCategories.length !== metadata.counts.categories || manifest.counts.categories !== packageCategories.length) fail('Production KB category count mismatch');

  assertUnique(packageProducts.map((product) => product.product_id), 'product_id');
  assertUnique(packageAliases.map((alias) => alias.alias_id), 'alias_id');
  assertUnique(packageCategories.map((category) => category.category_code), 'category_code');

  const productIds = new Set(packageProducts.map((product) => product.product_id));
  const categoryCodes = new Set(packageCategories.map((category) => category.category_code));
  for (const product of packageProducts) {
    if (!categoryCodes.has(product.category_code)) fail(`Product ${product.product_id} references missing category ${product.category_code}`);
  }
  for (const alias of packageAliases) {
    if (!productIds.has(alias.product_id)) fail(`Alias ${alias.alias_id} references missing product ${alias.product_id}`);
  }

  return { metadata, manifest, products: packageProducts, aliases: packageAliases, categories: packageCategories };
}

// The same normalization as the SQL below (NFC(casefold(NFC(btrim)))) for the Cyrillic/Latin terms of the package.
function normalizedTerm(value: string) {
  return value.trim().normalize('NFC').toLowerCase().normalize('NFC');
}

// Every term of the package (canonical RU, canonical KK, aliases) → the one KB Product that owns it.
function packageTermOwners(loaded: LoadedPackage) {
  const owners = new Map<string, string>();
  const own = (term: string, productId: string) => {
    const key = normalizedTerm(term);
    if (!owners.has(key)) owners.set(key, productId);
  };
  for (const product of loaded.products) {
    own(product.canonical_name_ru, product.product_id);
    own(product.canonical_name_kk, product.product_id);
  }
  for (const alias of loaded.aliases) own(alias.alias, alias.product_id);
  return owners;
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

async function candidatesByNormalizedTerm(tx: Tx, term: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select id from products
    where normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
      = normalize(casefold(normalize(btrim(${term}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
    union
    select product_id as id from product_localized_names
    where normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
      = normalize(casefold(normalize(btrim(${term}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
    union
    select product_id as id from product_aliases
    where normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
      = normalize(casefold(normalize(btrim(${term}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
    limit 2
  `);
  return result.rows.map((row) => row.id);
}

// Every Product that owns the term, with where it owns it: canonical name, localized name or alias (KB or not).
async function termOwners(tx: Tx, term: string) {
  const result = await tx.execute<{ id: string; source: 'name' | 'localized' | 'kb_alias' | 'alias' }>(sql`
    select id, 'name' as source from products
    where normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
      = normalize(casefold(normalize(btrim(${term}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
    union
    select product_id as id, 'localized' as source from product_localized_names
    where normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
      = normalize(casefold(normalize(btrim(${term}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
    union
    select product_id as id, case when kb_alias_id is null then 'alias' else 'kb_alias' end as source from product_aliases
    where normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
      = normalize(casefold(normalize(btrim(${term}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
  `);
  return result.rows;
}

// The only term collisions inside a pinned package: v1 gives these KK canonical names to two Products each (v2 fixes all
// three). Verified against kb-package/v1: no other RU/KK name or alias of v1 is owned by two Products.
const LEGACY_V1_KK_COLLISIONS = [
  { term: 'Қой сирағы', products: ['KAIDA-P0042', 'KAIDA-P0132'] },
  { term: 'Қаймақ', products: ['KAIDA-P0275', 'KAIDA-P0276'] },
  { term: 'Сүзбе', products: ['KAIDA-P0277', 'KAIDA-P0741'] },
] as const;

function isLegacyV1KkCollision(term: string, kbProductId: string, otherKbProductId: string | undefined) {
  if (!otherKbProductId || otherKbProductId === kbProductId) return false;
  return LEGACY_V1_KK_COLLISIONS.some((collision) =>
    normalizedTerm(collision.term) === normalizedTerm(term) &&
    (collision.products as readonly string[]).includes(kbProductId) &&
    (collision.products as readonly string[]).includes(otherKbProductId));
}

async function assertTermSafeForProduct(tx: Tx, term: string, productId: string, context: string) {
  const candidates = new Set(await candidatesByNormalizedTerm(tx, term));
  for (const candidate of candidates) {
    if (candidate !== productId) fail(`${context} conflicts with another Product: ${term}`);
  }
}

async function upsertAlias(tx: Tx, input: { kbAliasId?: string; productId: string; name: string; locale: Locale | null }) {
  await assertTermSafeForProduct(tx, input.name, input.productId, 'Alias');
  if (input.kbAliasId) {
    const byKb = await tx.select().from(productAliases).where(eq(productAliases.kbAliasId, input.kbAliasId)).limit(1);
    if (byKb[0] && byKb[0].productId !== input.productId) fail(`KB alias ${input.kbAliasId} already belongs to another Product`);
  }
  const existing = await tx.execute<{ id: string; product_id: string }>(sql`
    select id, product_id from product_aliases
    where product_id = ${input.productId}
      and normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
        = normalize(casefold(normalize(btrim(${input.name}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
    limit 1
  `);
  const current = existing.rows[0];
  if (current) {
    await tx.update(productAliases)
      .set({ locale: input.locale, kbAliasId: input.kbAliasId ?? null })
      .where(eq(productAliases.id, current.id));
    return current.id;
  }
  const id = randomUUID();
  await tx.insert(productAliases).values({ id, productId: input.productId, name: input.name, locale: input.locale, kbAliasId: input.kbAliasId ?? null });
  return id;
}

// Adoption only (Product had no KB ID yet): a previous non-package RU/KK name stays searchable as an alias of the same Product
// where safe — never when the term belongs to another Product of the incoming package or already resolves to another Product.
// A Product already installed under its KB ID has package-owned names: a newer package replaces them without an alias, so a
// corrected v1 name (e.g. KK «Қызыл» of «Кизил», «Қаймақ» of «Сметана») is not kept (production-kb-v2 contract §5).
async function preserveLocalizedNameAsAlias(
  tx: Tx,
  input: { productId: string; kbProductId: string; locale: Locale; existingName: string; packageName: string; owners: Map<string, string> },
) {
  if (input.existingName.trim() === input.packageName.trim()) return;
  const owner = input.owners.get(normalizedTerm(input.existingName));
  if (owner !== undefined && owner !== input.kbProductId) return;
  const candidates = await candidatesByNormalizedTerm(tx, input.existingName);
  if (candidates.some((candidate) => candidate !== input.productId)) return;
  await upsertAlias(tx, { productId: input.productId, name: input.existingName, locale: input.locale });
}

async function readInstall(tx: Tx) {
  return (await tx.select().from(kbPackageInstall).limit(1))[0];
}

function assertNotDowngrade(installed: Awaited<ReturnType<typeof readInstall>>, metadata: ProductionKbPackageMetadata) {
  if (!installed) return;
  const installedOrder = PRODUCTION_KB_PACKAGES.findIndex((candidate) => candidate.packageName === installed.packageName);
  const incomingOrder = PRODUCTION_KB_PACKAGES.findIndex((candidate) => candidate.packageName === metadata.packageName);
  if (installedOrder > incomingOrder) fail(`Production KB package ${metadata.packageName} is older than the installed ${installed.packageName}`);
}

// The install record already names exactly this package (identity, manifest and counts).
function installMatches(installed: Awaited<ReturnType<typeof readInstall>>, loaded: LoadedPackage) {
  const { metadata } = loaded;
  return installed !== undefined &&
    installed.packageName === metadata.packageName &&
    installed.packageVersion === metadata.packageVersion &&
    installed.packageSchemaVersion === metadata.packageSchemaVersion &&
    installed.sourceCheckpointTag === metadata.sourceCheckpointTag &&
    installed.sourceCommitSha === metadata.sourceCommitSha &&
    installed.manifestSha256 === metadata.manifestSha256 &&
    installed.productsCount === loaded.products.length &&
    installed.aliasesCount === loaded.aliases.length &&
    installed.categoriesCount === loaded.categories.length;
}

async function writeLocalizedNames(tx: Tx, productId: string, product: PackageProduct) {
  for (const localized of [
    { locale: 'ru' as const, name: product.canonical_name_ru },
    { locale: 'kk' as const, name: product.canonical_name_kk },
  ]) {
    await tx.insert(productLocalizedNames).values({ productId, locale: localized.locale, name: localized.name })
      .onConflictDoUpdate({
        target: [productLocalizedNames.productId, productLocalizedNames.locale],
        set: { name: localized.name },
      });
  }
}

// Adoption or creation of a Product that has no runtime row under its KB ID yet.
async function resolveRuntimeProduct(tx: Tx, product: PackageProduct, resolved: Map<string, string>) {
  const canonicalCandidates = await tx.execute<{ id: string; kb_product_id: string | null }>(sql`
    select id, kb_product_id from products
    where normalize(casefold(normalize(btrim(name), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
      = normalize(casefold(normalize(btrim(${product.canonical_name_ru}), NFC) collate pg_catalog.pg_unicode_fast), NFC) collate pg_catalog.pg_unicode_fast
    limit 2
  `);
  if (canonicalCandidates.rows.length > 1) fail(`Ambiguous Product adoption for ${product.product_id}`);
  const existing = canonicalCandidates.rows[0];
  if (existing) {
    if (existing.kb_product_id && existing.kb_product_id !== product.product_id) fail(`Product ${existing.id} already has another KB ID`);
    await tx.update(products).set({ kbProductId: product.product_id, name: product.canonical_name_ru }).where(eq(products.id, existing.id));
    resolved.set(product.product_id, existing.id);
    return { id: existing.id, adopted: true, created: false };
  }

  const id = randomUUID();
  await tx.insert(products).values({ id, name: product.canonical_name_ru, kbProductId: product.product_id });
  resolved.set(product.product_id, id);
  return { id, adopted: false, created: true };
}

export async function importProductionKbPackage(
  db: Database,
  packageDir?: string,
  pinned?: ProductionKbPackageMetadata,
): Promise<ProductionKbImportResult> {
  const loaded = await loadProductionKbPackage(packageDir, pinned);
  const metadata = loaded.metadata;
  const owners = packageTermOwners(loaded);
  return await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(420021)`);
    const installed = await readInstall(tx);
    assertNotDowngrade(installed, metadata);
    let adoptedProducts = 0;
    let createdProducts = 0;
    const resolved = new Map<string, string>();

    for (const category of loaded.categories) {
      await tx.insert(productCategories).values({ code: category.category_code, labelRu: category.category_ru, labelKk: category.category_kk })
        .onConflictDoUpdate({ target: productCategories.code, set: { labelRu: category.category_ru, labelKk: category.category_kk } });
    }

    // Pass 1 — Products already installed under their KB ID: package-owned names are replaced by the incoming package first,
    // without keeping the old name as an alias, so a corrected name (the v1 → v2 KK fixes) frees its term before anything
    // else claims it (production-kb-v2 contract §5).
    const pending: PackageProduct[] = [];
    for (const product of loaded.products) {
      const byKb = (await tx.select({ id: products.id }).from(products).where(eq(products.kbProductId, product.product_id)).limit(1))[0];
      if (!byKb) {
        pending.push(product);
        continue;
      }
      await tx.update(products).set({ name: product.canonical_name_ru }).where(eq(products.id, byKb.id));
      resolved.set(product.product_id, byKb.id);
      await writeLocalizedNames(tx, byKb.id, product);
    }

    // Pass 2 — adoption by canonical RU name or creation; a previous non-package name is retained as an alias where safe.
    for (const product of pending) {
      const resolution = await resolveRuntimeProduct(tx, product, resolved);
      if (resolution.adopted) adoptedProducts += 1;
      if (resolution.created) createdProducts += 1;
      const currentLocalized = await tx.select().from(productLocalizedNames).where(eq(productLocalizedNames.productId, resolution.id));
      for (const localized of currentLocalized) {
        if (localized.locale !== 'ru' && localized.locale !== 'kk') continue;
        const packageName = localized.locale === 'kk' ? product.canonical_name_kk : product.canonical_name_ru;
        await preserveLocalizedNameAsAlias(tx, {
          productId: resolution.id, kbProductId: product.product_id, locale: localized.locale, existingName: localized.name, packageName, owners,
        });
      }
      await writeLocalizedNames(tx, resolution.id, product);
    }

    // Pass 3 — every canonical RU/KK name of the package must resolve to its own Product only. Any other Product that owns
    // the term — by name, localized name or alias, inside or outside the package (e.g. an operator-created Product, or an
    // adopted one whose manual alias is another package Product's name) — would make the Catalog ambiguous, so the whole
    // import is refused and rolled back. The single exemption is the legacy v1 package itself, and only for its three pinned
    // KK localized-name collisions (LEGACY_V1_KK_COLLISIONS, which v2 fixes): the other Product of the exact pinned pair may
    // own the exact pinned KK term as its KK localized name. Never a RU name, never an alias (KB or manual).
    const legacyV1 = metadata.manifestSha256 === PRODUCTION_KB_PACKAGE_V1.manifestSha256;
    const kbIdOf = new Map([...resolved].map(([kbId, runtimeId]) => [runtimeId, kbId]));
    const assertPackageNameOwned = async (term: string, product: PackageProduct, productId: string, locale: Locale) => {
      for (const owner of await termOwners(tx, term)) {
        if (owner.id === productId) continue;
        if (legacyV1 && locale === 'kk' && owner.source === 'localized' && isLegacyV1KkCollision(term, product.product_id, kbIdOf.get(owner.id))) continue;
        fail(`Product ${product.product_id} ${locale.toUpperCase()} name conflicts with another Product: ${term}`);
      }
    };
    for (const product of loaded.products) {
      const productId = resolved.get(product.product_id);
      if (!productId) fail(`Product ${product.product_id} was not resolved`);
      await assertPackageNameOwned(product.canonical_name_ru, product, productId, 'ru');
      await assertPackageNameOwned(product.canonical_name_kk, product, productId, 'kk');
      await tx.insert(productCategoryLinks).values({ productId, categoryCode: product.category_code })
        .onConflictDoUpdate({ target: productCategoryLinks.productId, set: { categoryCode: product.category_code } });
    }

    for (const alias of loaded.aliases) {
      const productId = resolved.get(alias.product_id);
      if (!productId) fail(`Alias ${alias.alias_id} references unresolved Product ${alias.product_id}`);
      await upsertAlias(tx, { kbAliasId: alias.alias_id, productId, name: alias.alias, locale: alias.language });
    }

    // A repeat import of the installed package that adopts and creates nothing leaves the install record (installed_at
    // included) untouched: provenance changes only when the installation does.
    const unchangedInstall = installMatches(installed, loaded) && adoptedProducts === 0 && createdProducts === 0;
    if (!unchangedInstall) {
      await tx.insert(kbPackageInstall).values({
        id: true,
        packageName: loaded.manifest.package_name,
        packageVersion: loaded.manifest.package_version,
        packageSchemaVersion: loaded.manifest.package_schema_version,
        sourceCheckpointTag: metadata.sourceCheckpointTag,
        sourceCommitSha: metadata.sourceCommitSha,
        manifestSha256: metadata.manifestSha256,
        productsCount: loaded.products.length,
        aliasesCount: loaded.aliases.length,
        categoriesCount: loaded.categories.length,
      }).onConflictDoUpdate({
        target: kbPackageInstall.id,
        set: {
          packageName: loaded.manifest.package_name,
          packageVersion: loaded.manifest.package_version,
          packageSchemaVersion: loaded.manifest.package_schema_version,
          sourceCheckpointTag: metadata.sourceCheckpointTag,
          sourceCommitSha: metadata.sourceCommitSha,
          manifestSha256: metadata.manifestSha256,
          productsCount: loaded.products.length,
          aliasesCount: loaded.aliases.length,
          categoriesCount: loaded.categories.length,
          installedAt: new Date(),
        },
      });
    }

    const representedProducts = Number((await tx.execute<{ count: string }>(sql`select count(*)::text as count from products where kb_product_id is not null`)).rows[0]?.count ?? '0');
    const representedAliases = Number((await tx.execute<{ count: string }>(sql`select count(*)::text as count from product_aliases where kb_alias_id is not null`)).rows[0]?.count ?? '0');
    const representedCategories = Number((await tx.execute<{ count: string }>(sql`select count(*)::text as count from product_categories`)).rows[0]?.count ?? '0');
    if (representedProducts < loaded.products.length || representedAliases < loaded.aliases.length || representedCategories !== loaded.categories.length) {
      fail('Production KB representation counts mismatch after import');
    }

    return {
      products: loaded.products.length,
      aliases: loaded.aliases.length,
      categories: loaded.categories.length,
      adoptedProducts,
      createdProducts,
    };
  });
}
