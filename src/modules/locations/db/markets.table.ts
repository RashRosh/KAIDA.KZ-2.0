import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// B-MARKET-TEXT (0041): the KAIDA-curated market directory. Sellers only choose from it; they never add or edit a market.
export const markets = pgTable('markets', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  nameRu: text('name_ru').notNull(),
  nameKk: text('name_kk').notNull(),
  city: text('city').notNull().default('Алматы'),
  addressText: text('address_text').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(100),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('markets_active_sort_idx').on(table.sortOrder, table.nameRu).where(sql`${table.isActive} = true`),
  check('markets_name_ru_length', sql`char_length(btrim(${table.nameRu})) BETWEEN 1 AND 120`),
  check('markets_name_kk_length', sql`char_length(btrim(${table.nameKk})) BETWEEN 1 AND 120`),
  check('markets_address_text_length', sql`char_length(btrim(${table.addressText})) BETWEEN 1 AND 300`),
]);
