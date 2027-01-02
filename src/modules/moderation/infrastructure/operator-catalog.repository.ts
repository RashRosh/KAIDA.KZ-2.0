import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { operatorCatalogAudit, operatorCatalogDismissals } from '../db/operator-catalog.tables';
import type { CatalogAuditAction } from '../contracts/operator-catalog.contract';

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

// The catalog link of the card's non-deleted offers (all points share it); null = free title. Undefined = no such card.
export async function findCardCatalogLink(database: Db, cardId: string): Promise<{ productId: string | null } | undefined> {
  const result = await database.execute<{ product_id: string | null }>(sql`
    select (array_agg(product_id) filter (where product_id is not null))[1] as product_id
    from offers where card_id = ${cardId} and deleted_at is null and test_batch_id is null having count(*) > 0`);
  const row = result.rows[0];
  return row ? { productId: row.product_id } : undefined;
}

// Only offers.product_id changes: the Seller's title, title_search, price, contacts, last_confirmed_at, revision and
// updated_at stay as they are (contract §2 «Данные и инварианты»).
export async function setCardProduct(database: Db, cardId: string, productId: string | null): Promise<number> {
  const result = await database.execute(sql`update offers set product_id = ${productId} where card_id = ${cardId} and deleted_at is null and test_batch_id is null`);
  return result.rowCount ?? 0;
}

export async function insertCatalogDismissal(database: Db, cardId: string, operatorUserId: string): Promise<boolean> {
  const rows = await database.insert(operatorCatalogDismissals).values({ cardId, operatorUserId })
    .onConflictDoNothing().returning({ cardId: operatorCatalogDismissals.cardId });
  return rows.length === 1;
}

export async function deleteCatalogDismissal(database: Db, cardId: string): Promise<boolean> {
  const rows = await database.delete(operatorCatalogDismissals).where(eq(operatorCatalogDismissals.cardId, cardId))
    .returning({ cardId: operatorCatalogDismissals.cardId });
  return rows.length === 1;
}

export async function insertCatalogAudit(database: Db, values: {
  operatorUserId: string; action: CatalogAuditAction; cardId: string | null; productId: string | null; details: Record<string, unknown> | null;
}): Promise<void> {
  await database.insert(operatorCatalogAudit).values(values);
}
