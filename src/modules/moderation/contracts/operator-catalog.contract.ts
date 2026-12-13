import { z } from 'zod';

// operator-free-title-catalog: the operator links a free-title card to the catalog, adds a new Product (RU required,
// KK optional — PO decision «А», 2026-12-13) or marks the card «Проверено, каталог не нужен».

export const CATALOG_AUDIT_ACTIONS = ['link_card', 'unlink_card', 'create_product', 'dismiss_card', 'undismiss_card'] as const;
export type CatalogAuditAction = (typeof CATALOG_AUDIT_ACTIONS)[number];

export const CATALOG_NAME_MIN = 2;
export const CATALOG_NAME_MAX = 80;
export const CATALOG_ALIASES_MAX = 10;

// Same key for «Урюк», «урюк» and «сушёный» / «сушеный»: a duplicate alias of the same product is dropped.
export function catalogNameKey(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

const name = z.string().trim().min(CATALOG_NAME_MIN).max(CATALOG_NAME_MAX);

const optionalKazakhName = z.string().nullable().optional()
  .transform((value) => {
    const trimmed = value?.trim() ?? '';
    return trimmed === '' ? null : trimmed;
  })
  .refine((value) => value === null || (value.length >= CATALOG_NAME_MIN && value.length <= CATALOG_NAME_MAX), {
    message: `Название на казахском — от ${CATALOG_NAME_MIN} до ${CATALOG_NAME_MAX} символов.`,
  });

const aliasList = z.array(z.string().max(200)).max(CATALOG_ALIASES_MAX).optional()
  .transform((values) => (values ?? []).map((value) => value.trim()).filter((value) => value !== ''))
  .refine((values) => values.every((value) => value.length >= CATALOG_NAME_MIN && value.length <= CATALOG_NAME_MAX), {
    message: `Каждый алиас — от ${CATALOG_NAME_MIN} до ${CATALOG_NAME_MAX} символов.`,
  });

export const catalogProductCreateBodySchema = z.object({
  nameRu: name,
  nameKk: optionalKazakhName,
  categoryCode: z.string().trim().regex(/^[A-Z0-9_]{1,64}$/),
  aliases: aliasList,
  linkCardId: z.uuid().nullable().optional().transform((value) => value ?? null),
}).strict().transform((body) => {
  const taken = new Set([catalogNameKey(body.nameRu), ...(body.nameKk ? [catalogNameKey(body.nameKk)] : [])]);
  const aliases: string[] = [];
  for (const alias of body.aliases) {
    const key = catalogNameKey(alias);
    if (taken.has(key)) continue;
    taken.add(key);
    aliases.push(alias);
  }
  return { ...body, aliases };
});

export type CatalogProductCreateInput = z.output<typeof catalogProductCreateBodySchema>;

export const catalogLinkBodySchema = z.object({ productId: z.uuid() }).strict();

export const catalogSearchQuerySchema = z.object({ q: z.string().trim().min(1).max(CATALOG_NAME_MAX) });

export const CATALOG_SEARCH_LIMIT = 10;

export type CatalogCategoryView = { code: string; labelRu: string; labelKk: string };

export type CatalogProductCreated = { id: string; nameRu: string; nameKk: string | null; categoryCode: string };

export class DuplicateCatalogProductError extends Error {
  readonly code = 'DUPLICATE_CATALOG_PRODUCT' as const;
  constructor(readonly existingProduct: { id: string; name: string }) {
    super(`Такой товар уже есть в каталоге: «${existingProduct.name}».`);
    this.name = 'DuplicateCatalogProductError';
  }
}

export class CatalogCategoryNotFoundError extends Error {
  readonly code = 'CATALOG_CATEGORY_NOT_FOUND' as const;
  constructor() {
    super('Такой категории нет в каталоге.');
    this.name = 'CatalogCategoryNotFoundError';
  }
}

export class CatalogProductNotFoundError extends Error {
  readonly code = 'CATALOG_PRODUCT_NOT_FOUND' as const;
  constructor() {
    super('Товар каталога не найден.');
    this.name = 'CatalogProductNotFoundError';
  }
}
