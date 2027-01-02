import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../../identity/db/users.table';
import { testSeedBatches } from '../../test-mode/db/test-seed-batches.table';

// A processed, metadata-free photo. Files live in photo storage under the id; this row only records ownership and
// the stored display dimensions. Owned by the uploading user so a Seller can add photos before the Seller record exists.
// releasedAt marks an unattached photo as logically released from the 50-photo quota without deleting files (R2 invariant).
export const photos = pgTable('photos', {
  id: uuid('id').defaultRandom().primaryKey(),
  ownerUserId: uuid('owner_user_id').notNull().references(() => users.id),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  releasedAt: timestamp('released_at', { withTimezone: true }),
  testBatchId: text('test_batch_id').references(() => testSeedBatches.batchId, { onDelete: 'restrict' }),
}, (table) => [
  index('photos_test_batch_id_idx').on(table.testBatchId).where(sql`${table.testBatchId} IS NOT NULL`),
  index('photos_owner_user_id_idx').on(table.ownerUserId),
  index('photos_owner_unreleased_created_idx').on(table.ownerUserId, table.createdAt).where(sql`${table.releasedAt} IS NULL`),
  index('photos_owner_created_idx').on(table.ownerUserId, table.createdAt),
  check('photos_dimensions_positive', sql`${table.width} >= 1 AND ${table.height} >= 1`),
]);
