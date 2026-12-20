import { sql } from 'drizzle-orm';
import { bigint, char, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sellers } from './sellers.table';

// seller-tg-contact (0042): the Seller's Telegram contact proved through the KAIDA bot. The stable Telegram user id is
// the key for refreshing the username and is never returned by any API; buyers only ever get https://t.me/<username>.
// A separate domain from the login link (telegram_otp_links).
export const sellerTelegramContacts = pgTable('seller_telegram_contacts', {
  sellerId: uuid('seller_id').primaryKey().references(() => sellers.id, { onDelete: 'cascade' }),
  telegramUserId: bigint('telegram_user_id', { mode: 'number' }).notNull(),
  telegramUsername: text('telegram_username'),
  linkedAt: timestamp('linked_at', { withTimezone: true }).notNull(),
  usernameCheckedAt: timestamp('username_checked_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (table) => [
  check('seller_telegram_contacts_user_id_positive', sql`${table.telegramUserId} > 0`),
  check('seller_telegram_contacts_username_format', sql`${table.telegramUsername} IS NULL OR ${table.telegramUsername} ~ '^[a-z][a-z0-9_]{3,30}[a-z0-9]$'`),
  index('seller_telegram_contacts_telegram_user_id_idx').on(table.telegramUserId),
]);

// Single-use bot links (15 minutes); only the SHA-256 digest of the token is stored.
export const telegramContactLinkTokens = pgTable('telegram_contact_link_tokens', {
  tokenDigest: char('token_digest', { length: 64 }).primaryKey(),
  sellerId: uuid('seller_id').notNull().references(() => sellers.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
}, (table) => [
  check('telegram_contact_link_tokens_digest_format', sql`${table.tokenDigest} ~ '^[0-9a-f]{64}$'`),
  check('telegram_contact_link_tokens_locale_allowed', sql`${table.locale} IN ('ru', 'kk')`),
  check('telegram_contact_link_tokens_expiry_after_creation', sql`${table.expiresAt} > ${table.createdAt}`),
  index('telegram_contact_link_tokens_expires_at_idx').on(table.expiresAt),
  index('telegram_contact_link_tokens_seller_created_idx').on(table.sellerId, table.createdAt),
]);
