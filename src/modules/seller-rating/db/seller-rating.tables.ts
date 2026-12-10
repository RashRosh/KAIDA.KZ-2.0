import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../../identity/db/users.table';
import { sellers } from '../../sellers/db/sellers.table';
import { offerReports } from '../../moderation/db/offer-reports.table';

// seller-rating (migration 0036): raw SQL is the source of truth for constraints, triggers and partial indexes.
export const sellerRatingFlags = pgTable('seller_rating_flags', {
  id: uuid('id').defaultRandom().primaryKey(),
  sellerId: uuid('seller_id').notNull().references(() => sellers.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'burst' | 'new_accounts' | 'complaints'>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id),
  resolution: text('resolution').$type<'count' | 'exclude' | 'reviewed' | 'expired'>(),
  rationale: text('rationale'),
});

export const offerReportSellerReplies = pgTable('offer_report_seller_replies', {
  reportId: uuid('report_id').primaryKey().references(() => offerReports.id, { onDelete: 'cascade' }),
  sellerId: uuid('seller_id').notNull().references(() => sellers.id, { onDelete: 'cascade' }),
  reply: text('reply').$type<'fixed' | 'disagree'>().notNull(),
  comment: text('comment').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const visitOutcomeRatingExclusions = pgTable('visit_outcome_rating_exclusions', {
  outcomeId: uuid('outcome_id').primaryKey(),
  operatorUserId: uuid('operator_user_id').notNull().references(() => users.id),
  flagId: uuid('flag_id').references(() => sellerRatingFlags.id),
  rationale: text('rationale').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

