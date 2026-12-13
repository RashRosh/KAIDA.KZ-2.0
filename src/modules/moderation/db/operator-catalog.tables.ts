import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { products } from '../../catalog/db/products.table';
import { users } from '../../identity/db/users.table';
import type { CatalogAuditAction } from '../contracts/operator-catalog.contract';

// operator-free-title-catalog: «Проверено, каталог не нужен» for one card (one row per card, removed on undo or link).
export const operatorCatalogDismissals = pgTable('operator_catalog_dismissals', {
  cardId: uuid('card_id').primaryKey(),
  operatorUserId: uuid('operator_user_id').notNull().references(() => users.id),
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }).notNull().defaultNow(),
});

// The service log of the operator's catalog decisions; never shown to Sellers.
export const operatorCatalogAudit = pgTable('operator_catalog_audit', {
  id: uuid('id').defaultRandom().primaryKey(),
  operatorUserId: uuid('operator_user_id').notNull().references(() => users.id),
  action: text('action').$type<CatalogAuditAction>().notNull(),
  cardId: uuid('card_id'),
  productId: uuid('product_id').references(() => products.id),
  details: jsonb('details').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('operator_catalog_audit_created_at_idx').on(table.createdAt.desc()),
  index('operator_catalog_audit_card_id_idx').on(table.cardId),
  check('operator_catalog_audit_action_allowed', sql`${table.action} IN ('link_card', 'unlink_card', 'create_product', 'dismiss_card', 'undismiss_card')`),
]);
