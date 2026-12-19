import { sql } from 'drizzle-orm';
import { bigint, char, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.table';

export const telegramOtpLinks = pgTable('telegram_otp_links', {
  phoneE164: text('phone_e164').primaryKey(),
  telegramUserId: bigint('telegram_user_id', { mode: 'number' }).notNull().unique(),
  telegramChatId: bigint('telegram_chat_id', { mode: 'number' }).notNull(),
  linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check('telegram_otp_links_phone_e164_format', sql`${table.phoneE164} ~ '^\\+[1-9][0-9]{7,14}$'`),
]);

export const telegramOtpLinkTokens = pgTable('telegram_otp_link_tokens', {
  tokenDigest: char('token_digest', { length: 64 }).primaryKey(),
  purpose: text('purpose').notNull(),
  challengeId: uuid('challenge_id').notNull(),
  phoneE164: text('phone_e164').notNull(),
  codeEncrypted: text('code_encrypted'),
  pendingTelegramUserId: bigint('pending_telegram_user_id', { mode: 'number' }),
  locale: text('locale').notNull().default('ru'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  operatorRevealedAt: timestamp('operator_revealed_at', { withTimezone: true }),
}, (table) => [
  check('telegram_otp_link_tokens_digest_format', sql`${table.tokenDigest} ~ '^[0-9a-f]{64}$'`),
  check('telegram_otp_link_tokens_purpose_allowed', sql`${table.purpose} IN ('login', 'point_contact')`),
  check('telegram_otp_link_tokens_phone_e164_format', sql`${table.phoneE164} ~ '^\\+[1-9][0-9]{7,14}$'`),
  check('telegram_otp_link_tokens_locale_allowed', sql`${table.locale} IN ('ru', 'kk')`),
  check('telegram_otp_link_tokens_expiry_after_creation', sql`${table.expiresAt} > ${table.createdAt}`),
  index('telegram_otp_link_tokens_phone_purpose_created_idx').on(table.phoneE164, table.purpose, table.createdAt),
  index('telegram_otp_link_tokens_expires_at_idx').on(table.expiresAt),
  index('telegram_otp_link_tokens_pending_user_active_idx')
    .on(table.pendingTelegramUserId)
    .where(sql`${table.deliveredAt} IS NULL AND ${table.operatorRevealedAt} IS NULL`),
]);

export const operatorManualOtpEvents = pgTable('operator_manual_otp_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  operatorUserId: uuid('operator_user_id').notNull().references(() => users.id),
  targetPhoneE164: text('target_phone_e164').notNull(),
  purpose: text('purpose').notNull(),
  challengeId: uuid('challenge_id').notNull(),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check('operator_manual_otp_events_phone_e164_format', sql`${table.targetPhoneE164} ~ '^\\+[1-9][0-9]{7,14}$'`),
  check('operator_manual_otp_events_purpose_allowed', sql`${table.purpose} IN ('login', 'point_contact')`),
  check('operator_manual_otp_events_reason_length', sql`char_length(trim(${table.reason})) BETWEEN 1 AND 200`),
  index('operator_manual_otp_events_created_at_idx').on(table.createdAt),
  index('operator_manual_otp_events_phone_created_idx').on(table.targetPhoneE164, table.createdAt),
]);
