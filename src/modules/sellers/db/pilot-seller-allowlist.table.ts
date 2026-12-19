import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../../identity/db/users.table';

export const pilotSellerAllowlist = pgTable('pilot_seller_allowlist', {
  phoneE164: text('phone_e164').primaryKey(),
  note: text('note').notNull().default(''),
  addedByUserId: uuid('added_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check('pilot_seller_allowlist_phone_e164_format', sql`${table.phoneE164} ~ '^\\+[1-9][0-9]{7,14}$'`),
  check('pilot_seller_allowlist_note_length', sql`char_length(${table.note}) <= 200`),
]);
