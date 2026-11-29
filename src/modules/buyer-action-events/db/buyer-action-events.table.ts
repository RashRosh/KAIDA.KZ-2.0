import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// buyer-action-events (docs/slices/buyer-action-events): one row per buyer tap on «Маршрут» or a contact button of an Offer —
// taps, not people and not visits. Deliberately NO user id, visitor cookie or its hash, session/device key, IP, user agent or
// geolocation; `occurred_at` is truncated to the hour. Offer, point and seller are resolved by the server, never by the client.
// No foreign keys: the events are auxiliary, expire after the retention period and must never block deleting an Offer.
export const buyerActionEvents = pgTable('buyer_action_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  offerId: uuid('offer_id').notNull(),
  locationId: uuid('location_id').notNull(),
  sellerId: uuid('seller_id').notNull(),
  action: text('action').notNull(),
  // phone / whatsapp / telegram for `contact`, NULL for `route`
  channel: text('channel'),
  surface: text('surface').notNull(),
  // organic = real buyers; dev / test / synthetic must never be read as real taps.
  origin: text('origin').notNull(),
}, (table) => [
  index('buyer_action_events_seller_location_idx').on(table.origin, table.sellerId, table.locationId, table.occurredAt),
  index('buyer_action_events_occurred_at_idx').on(table.occurredAt),
  check('buyer_action_events_action_channel_check', sql`(${table.action} = 'route' AND ${table.channel} IS NULL)
    OR (${table.action} = 'contact' AND ${table.channel} IS NOT NULL AND ${table.channel} IN ('phone','whatsapp','telegram'))`),
  check('buyer_action_events_surface_check', sql`${table.surface} IN ('search','offer')`),
  check('buyer_action_events_origin_check', sql`${table.origin} IN ('organic','dev','test','synthetic')`),
]);
