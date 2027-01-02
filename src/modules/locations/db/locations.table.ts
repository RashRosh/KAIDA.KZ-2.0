import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sellers } from '../../sellers/db/sellers.table';
import { testSeedBatches } from '../../test-mode/db/test-seed-batches.table';
import { templateOpeningHours, type OpeningHours } from '../hours/opening-hours';
import { markets } from './markets.table';

export const locations = pgTable('locations', {
  id: uuid('id').defaultRandom().primaryKey(),
  sellerId: uuid('seller_id').notNull().references(() => sellers.id),
  name: text('name').notNull(),
  addressText: text('address_text').notNull(),
  type: text('type').notNull(),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  // Point contacts: public only while the number is verified for the Seller (seller_verified_phones or login phone).
  phoneE164: text('phone_e164'),
  whatsappPhoneE164: text('whatsapp_phone_e164'),
  // Normalized Telegram username. seller-tg-contact (D-1 = A): public only while telegramVerifiedAt is set, i.e. the point
  // shows the Seller's contact linked through the KAIDA bot; an earlier typed value stays stored but hidden.
  telegramUsername: text('telegram_username'),
  // seller-tg-contact (0042): set while the point shows the Seller's bot-linked Telegram («Показывать мой Telegram»).
  telegramVerifiedAt: timestamp('telegram_verified_at', { withTimezone: true }),
  openingHours: jsonb('opening_hours').$type<OpeningHours>().notNull().default(templateOpeningHours()),
  // True while the hours are the template nobody has saved yet (migration or a point created without hours).
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  openingHoursNeedsReview: boolean('opening_hours_needs_review').notNull().default(true),
  // B-MARKET-TEXT (0041): the Seller's optional text place inside a market — a directory market or another market's name,
  // pavilion, row, stall and landmark. A description by the Seller, never a verified place on a market scheme.
  marketId: uuid('market_id').references(() => markets.id, { onDelete: 'restrict' }),
  marketCustomName: text('market_custom_name'),
  marketPavilion: text('market_pavilion'),
  marketRow: text('market_row'),
  marketStall: text('market_stall'),
  marketLandmark: text('market_landmark'),
  testBatchId: text('test_batch_id').references(() => testSeedBatches.batchId, { onDelete: 'restrict' }),
}, (table) => [
  index('locations_test_batch_id_idx').on(table.testBatchId).where(sql`${table.testBatchId} IS NOT NULL`),
  index('locations_market_id_idx').on(table.marketId).where(sql`${table.marketId} IS NOT NULL`),
  check('locations_market_custom_name_length', sql`${table.marketCustomName} IS NULL OR char_length(btrim(${table.marketCustomName})) BETWEEN 1 AND 120`),
  check('locations_market_choice_exclusive', sql`NOT (${table.marketId} IS NOT NULL AND ${table.marketCustomName} IS NOT NULL)`),
  check('locations_market_pavilion_length', sql`${table.marketPavilion} IS NULL OR char_length(btrim(${table.marketPavilion})) BETWEEN 1 AND 60`),
  check('locations_market_row_length', sql`${table.marketRow} IS NULL OR char_length(btrim(${table.marketRow})) BETWEEN 1 AND 40`),
  check('locations_market_stall_length', sql`${table.marketStall} IS NULL OR char_length(btrim(${table.marketStall})) BETWEEN 1 AND 40`),
  check('locations_market_landmark_length', sql`${table.marketLandmark} IS NULL OR char_length(btrim(${table.marketLandmark})) BETWEEN 1 AND 200`),
  index('locations_seller_id_idx').on(table.sellerId),
  // perf-search-geo (0038): the Nearby bounding-box range scan.
  index('locations_lat_lng_idx').on(table.latitude, table.longitude)
    .where(sql`${table.latitude} IS NOT NULL AND ${table.longitude} IS NOT NULL`),
  check('locations_name_not_blank', sql`char_length(btrim(${table.name})) >= 1`),
  check('locations_name_max_length', sql`char_length(btrim(${table.name})) <= 120`),
  check('locations_address_text_not_blank', sql`char_length(btrim(${table.addressText})) >= 1`),
  check('locations_address_text_max_length', sql`char_length(btrim(${table.addressText})) <= 500`),
  check('locations_type_allowed', sql`${table.type} IN ('market', 'shop', 'pavilion', 'home', 'other')`),
  check('locations_geo_complete_pair', sql`(${table.latitude} IS NULL AND ${table.longitude} IS NULL) OR (${table.latitude} IS NOT NULL AND ${table.longitude} IS NOT NULL)`),
  check('locations_latitude_range', sql`${table.latitude} IS NULL OR ${table.latitude} BETWEEN -90 AND 90`),
  check('locations_phone_e164_format', sql`${table.phoneE164} IS NULL OR ${table.phoneE164} ~ '^\\+[1-9][0-9]{1,14}$'`),
  check('locations_telegram_username_format', sql`${table.telegramUsername} IS NULL OR ${table.telegramUsername} ~ '^[a-z][a-z0-9_]{3,30}[a-z0-9]$'`),
  check('locations_whatsapp_phone_e164_format', sql`${table.whatsappPhoneE164} IS NULL OR ${table.whatsappPhoneE164} ~ '^\\+[1-9][0-9]{1,14}$'`),
  check('locations_opening_hours_object', sql`jsonb_typeof(${table.openingHours}) = 'object'`),
  check('locations_longitude_range', sql`${table.longitude} IS NULL OR ${table.longitude} BETWEEN -180 AND 180`),
]);
