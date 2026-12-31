import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Anti-pumping & per-challenge idempotency guard for outbound SMS OTP delivery.
// Stores zero PII, zero phone numbers, and zero OTP codes.
export const authOtpSmsDispatches = pgTable('auth_otp_sms_dispatches', {
  challengeId: uuid('challenge_id').primaryKey(),
  dayUtc: text('day_utc').notNull(),
  purpose: text('purpose').notNull(),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (table) => [
  check('auth_otp_sms_dispatches_day_utc_format', sql`${table.dayUtc} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  check('auth_otp_sms_dispatches_purpose_allowed', sql`${table.purpose} IN ('login', 'point_contact')`),
  check('auth_otp_sms_dispatches_status_allowed', sql`${table.status} IN ('pending', 'sent', 'failed', 'ambiguous_timeout')`),
  index('auth_otp_sms_dispatches_day_status_idx').on(table.dayUtc, table.status),
  index('auth_otp_sms_dispatches_created_at_idx').on(table.createdAt),
]);

// Durable cumulative lifetime SMS budget counter (survives UTC day rollover, retention purge, and restarts).
// Stores zero PII, zero phone numbers, and zero OTP codes.
export const authOtpSmsBudgetCounters = pgTable('auth_otp_sms_budget_counters', {
  scope: text('scope').primaryKey(),
  totalAttempts: integer('total_attempts').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (table) => [
  check('auth_otp_sms_budget_counters_scope_allowed', sql`${table.scope} IN ('global')`),
  check('auth_otp_sms_budget_counters_total_attempts_nonnegative', sql`${table.totalAttempts} >= 0`),
]);
