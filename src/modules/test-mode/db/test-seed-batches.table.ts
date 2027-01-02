import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../../identity/db/users.table';

export const testSeedBatches = pgTable('test_seed_batches', {
  batchId: text('batch_id').primaryKey(),
  productCount: integer('product_count').notNull(),
  offerCount: integer('offer_count').notNull(),
  syntheticOwnerUserId: uuid('synthetic_owner_user_id').notNull().references(() => users.id),
  createdByUserId: uuid('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check('test_seed_batches_batch_id_format', sql`${table.batchId} ~ '^[a-z0-9][a-z0-9_-]{2,63}$'`),
  check('test_seed_batches_product_count_exact_20', sql`${table.productCount} = 20`),
  check('test_seed_batches_offer_count_at_least_20', sql`${table.offerCount} >= 20`),
]);
