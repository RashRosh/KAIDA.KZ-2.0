import { and, asc, count, eq } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import type { Locale } from '../../../i18n/config';
import { products } from '../../catalog/db/products.table';
import { findCatalogProductNamesByIds } from '../../catalog/infrastructure/products.repository';
import { resolveCatalogProductName } from '../../catalog/projection/localized-product-name';
import type { BuyerInterest } from '../contracts/interests.contract';
import { buyerInterests } from '../db/buyer-interests.table';

export type InterestsDb = Pick<Database, 'select' | 'insert' | 'delete'>;

export async function findProductById(database: InterestsDb, productId: string) {
  const rows = await database
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  return rows[0] ?? null;
}

export async function listInterestsByUser(
  database: InterestsDb,
  userId: string,
  locale: Locale = 'ru',
): Promise<BuyerInterest[]> {
  const rows = await database
    .select({ productId: products.id, productName: products.name })
    .from(buyerInterests)
    .innerJoin(products, eq(products.id, buyerInterests.productId))
    .where(eq(buyerInterests.userId, userId))
    .orderBy(asc(products.name), asc(products.id));

  if (rows.length === 0) return [];
  const catalogNamesByProduct = await findCatalogProductNamesByIds(database, rows.map((row) => row.productId));
  return rows
    .map((row) => {
      const names = catalogNamesByProduct.get(row.productId) ?? { ru: row.productName, kk: null };
      const localized = resolveCatalogProductName(names, locale);
      return {
        product: {
          id: row.productId,
          name: localized.name,
          ...(localized.nameLocale ? { nameLocale: localized.nameLocale } : {}),
        },
      };
    })
    .sort((a, b) => a.product.name.localeCompare(b.product.name, locale) || a.product.id.localeCompare(b.product.id));
}

export async function countInterestsByUser(database: InterestsDb, userId: string): Promise<number> {
  const rows = await database
    .select({ total: count() })
    .from(buyerInterests)
    .where(eq(buyerInterests.userId, userId));
  return rows[0]?.total ?? 0;
}

export async function insertInterest(database: InterestsDb, userId: string, productId: string): Promise<void> {
  await database
    .insert(buyerInterests)
    .values({ userId, productId })
    .onConflictDoNothing({ target: [buyerInterests.userId, buyerInterests.productId] });
}

export async function deleteInterest(database: InterestsDb, userId: string, productId: string): Promise<void> {
  await database
    .delete(buyerInterests)
    .where(and(eq(buyerInterests.userId, userId), eq(buyerInterests.productId, productId)));
}
