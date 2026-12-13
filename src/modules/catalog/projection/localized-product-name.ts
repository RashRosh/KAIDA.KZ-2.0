import type { Locale } from '../../../i18n/config';

export type CatalogProductNames = {
  ru: string;
  kk: string | null;
};

export type ResolvedBuyerTitle = {
  name: string;
  nameLocale?: Locale;
};

function normalizeForPrefixMatch(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase().replaceAll('ё', 'е');
}

function startsWithCatalogName(title: string, catalogName: string): boolean {
  const normalizedTitle = normalizeForPrefixMatch(title);
  const normalizedCatalog = normalizeForPrefixMatch(catalogName);
  if (normalizedCatalog.length === 0) return false;
  if (normalizedTitle === normalizedCatalog) return true;
  if (!normalizedTitle.startsWith(normalizedCatalog)) return false;
  const boundaryChar = normalizedTitle.charAt(normalizedCatalog.length);
  return !/[\p{L}\p{N}]/u.test(boundaryChar);
}

// B-CATNAME-LOCALE (PO decision 2026-12-13, Option A):
// - Unlinked free-title cards keep the Seller's wording verbatim in every locale.
// - Catalog-linked cards keep the Seller's clarification when the Seller wrote in the buyer's locale
//   (title starts with the catalog name of that locale), and show the clean catalog name in the other locale.
// - If a catalog Product lacks a Kazakh translation, fall back to Russian with invisible `nameLocale: 'ru'`
//   for assistive technologies (WCAG 3.1.2).
export function resolveBuyerOfferTitle(
  input: { title: string; productId: string | null; catalogNames?: CatalogProductNames | null },
  locale: Locale,
): ResolvedBuyerTitle {
  if (input.productId === null || !input.catalogNames) {
    return { name: input.title };
  }
  const { ru, kk } = input.catalogNames;
  if (locale === 'ru') {
    return { name: startsWithCatalogName(input.title, ru) ? input.title : ru };
  }
  if (kk !== null) {
    return { name: startsWithCatalogName(input.title, kk) ? input.title : kk };
  }
  return {
    name: startsWithCatalogName(input.title, ru) ? input.title : ru,
    nameLocale: 'ru',
  };
}

export function resolveCatalogProductName(
  catalogNames: CatalogProductNames,
  locale: Locale,
): ResolvedBuyerTitle {
  if (locale === 'ru') return { name: catalogNames.ru };
  if (catalogNames.kk !== null) return { name: catalogNames.kk };
  return { name: catalogNames.ru, nameLocale: 'ru' };
}
