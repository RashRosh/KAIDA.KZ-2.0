import { sql } from 'drizzle-orm';
import { boolean, char, check, index, integer, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { products } from '../../catalog/db/products.table';
import { sellers } from '../../sellers/db/sellers.table';
import { locations } from '../../locations/db/locations.table';
import { testSeedBatches } from '../../test-mode/db/test-seed-batches.table';
import type { PriceUnitCode } from '../price-unit/price-unit';
import type { PackUnit } from '../pack/pack';
import type { WholesaleContainer } from '../wholesale/wholesale';

export type OfferStatus = 'active' | 'inactive';
// seller-archive (0043): why an Offer was soft-deleted — by the Seller («Удалить») or by the 30-day archive expiry.
export type OfferDeletedReason = 'seller' | 'archive_expiry';

export const offers = pgTable('offers', {
  id: uuid('id').defaultRandom().primaryKey(),
  // Optional catalog link (seller-showcase-editor): search by catalog names and aliases; never changes the title.
  productId: uuid('product_id').references(() => products.id),
  // The Seller's own product name and its normalized words for search.
  title: text('title').notNull(),
  titleSearch: text('title_search').notNull(),
  // Offers of one product in several points share card_id and title, unit, pack, comment and photos.
  cardId: uuid('card_id').notNull(),
  // true = this point keeps its own price; a common price change skips it unless the Seller chose it.
  priceOwn: boolean('price_own').notNull().default(false),
  packAmount: numeric('pack_amount'),
  packUnit: text('pack_unit').$type<PackUnit>(),
  sellerId: uuid('seller_id').notNull().references(() => sellers.id),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  priceAmount: numeric('price_amount'),
  priceCurrency: char('price_currency', { length: 3 }),
  priceUnitCode: text('price_unit_code').$type<PriceUnitCode>(),
  priceUnitValue: text('price_unit_value'),
  // wholesale-price: the optional wholesale line, shared by the card like the unit and the pack (all null = none).
  wholesalePriceAmount: numeric('wholesale_price_amount'),
  wholesaleBatchCount: integer('wholesale_batch_count'),
  wholesaleContainer: text('wholesale_container').$type<WholesaleContainer>(),
  wholesaleContainerText: text('wholesale_container_text'),
  wholesalePerContainer: numeric('wholesale_per_container'),
  sellerComment: text('seller_comment'),
  sellerCommentVersion: integer('seller_comment_version').notNull().default(1),
  status: text('status').$type<OfferStatus>().notNull(),
  lastConfirmedAt: timestamp('last_confirmed_at', { withTimezone: true }).notNull(),
  revision: integer('revision').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  // perf-search-geo (0038): derived columns kept in step by database triggers; application code never writes them.
  // Cover = the photo at position 0 of offer_photos (null when the Offer has no photos).
  coverPhotoId: uuid('cover_photo_id'),
  // An active operator removal of the card (offer_card_removals neither restored nor cleared).
  isOperatorRemoved: boolean('is_operator_removed').notNull().default(false),
  // Sorted distinct word_form_groups of the title words (filled from word-forms.v1.csv at runtime, never by a migration).
  searchGroups: text('search_groups').array().notNull().default(sql`'{}'::text[]`),
  // seller-archive (0043): a soft-deleted Offer is switched off for good; it never returns to any Seller or buyer surface.
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedReason: text('deleted_reason').$type<OfferDeletedReason>(),
  testBatchId: text('test_batch_id').references(() => testSeedBatches.batchId, { onDelete: 'restrict' }),
}, (table) => [
  index('offers_test_batch_id_idx').on(table.testBatchId).where(sql`${table.testBatchId} IS NOT NULL`),
  index('offers_card_id_idx').on(table.cardId),
  index('offers_product_visible_idx').on(table.productId, table.lastConfirmedAt.desc(), table.id)
    .where(sql`${table.status} = 'active' AND ${table.isOperatorRemoved} = false AND ${table.productId} IS NOT NULL`),
  index('offers_location_visible_idx').on(table.locationId, table.lastConfirmedAt.desc(), table.id)
    .where(sql`${table.status} = 'active' AND ${table.isOperatorRemoved} = false`),
  index('offers_seller_visible_idx').on(table.sellerId, table.locationId)
    .where(sql`${table.status} = 'active' AND ${table.isOperatorRemoved} = false`),
  index('offers_visible_confirmed_idx').on(table.lastConfirmedAt.desc(), table.id)
    .where(sql`${table.status} = 'active' AND ${table.isOperatorRemoved} = false`),
  index('offers_title_search_trgm_idx').using('gin', sql`(' ' || ${table.titleSearch}) gin_trgm_ops`).with({ fastupdate: false })
    .where(sql`${table.status} = 'active' AND ${table.isOperatorRemoved} = false`),
  index('offers_search_groups_gin_idx').using('gin', table.searchGroups).with({ fastupdate: false })
    .where(sql`${table.status} = 'active' AND ${table.isOperatorRemoved} = false`),
  check('offers_title_valid', sql`char_length(btrim(${table.title})) BETWEEN 1 AND 80 AND ${table.title} = btrim(${table.title})`),
  check('offers_pack_valid', sql`(${table.packAmount} IS NULL AND ${table.packUnit} IS NULL)
  OR (${table.packAmount} > 0 AND ${table.packUnit} IN ('g', 'kg', 'ml', 'l') AND ${table.priceUnitCode} IN ('package', 'piece'))`),
  check('offers_price_non_negative_finite', sql`${table.priceAmount} IS NULL OR (
    ${table.priceAmount} >= 0 AND ${table.priceAmount} NOT IN ('NaN'::numeric, 'Infinity'::numeric)
  )`),
  check('offers_price_requires_currency', sql`${table.priceAmount} IS NULL OR (
    ${table.priceCurrency} IS NOT NULL AND ${table.priceCurrency} ~ '^[A-Z]{3}$'
  )`),
  check('offers_status_allowed', sql`${table.status} IN ('active', 'inactive')`),
  check('offers_deletion_valid', sql`(${table.deletedAt} IS NULL AND ${table.deletedReason} IS NULL)
  OR (${table.deletedAt} IS NOT NULL AND ${table.status} = 'inactive' AND ${table.deletedReason} IS NOT NULL AND ${table.deletedReason} IN ('seller', 'archive_expiry'))`),
  check('offers_price_unit_valid', sql`(${table.priceUnitCode} IS NULL AND ${table.priceUnitValue} IS NULL)
  OR (${table.priceUnitCode} IN ('kg', 'piece', 'liter', 'package') AND ${table.priceUnitValue} IS NULL)
  OR (${table.priceUnitCode} = 'other' AND ${table.priceUnitValue} IS NOT NULL AND ${table.priceUnitValue} = btrim(${table.priceUnitValue}) AND char_length(${table.priceUnitValue}) >= 1)`),
  check('offers_seller_comment_version_positive', sql`${table.sellerCommentVersion} >= 1`),
  check('offers_active_price_required', sql`${table.status} <> 'active' OR (
    ${table.priceAmount} IS NOT NULL AND ${table.priceCurrency} = 'KZT'
  ) OR ${table.wholesalePriceAmount} IS NOT NULL`),
  check('offers_future_price_required', sql`(${table.priceAmount} IS NOT NULL AND ${table.priceCurrency} = 'KZT') OR ${table.wholesalePriceAmount} IS NOT NULL`),
  check('offers_wholesale_valid', sql`(
    ${table.wholesalePriceAmount} IS NULL AND ${table.wholesaleBatchCount} IS NULL AND ${table.wholesaleContainer} IS NULL
    AND ${table.wholesaleContainerText} IS NULL AND ${table.wholesalePerContainer} IS NULL
  ) OR (
    ${table.wholesalePriceAmount} IS NOT NULL AND ${table.wholesaleBatchCount} IS NOT NULL AND ${table.wholesaleContainer} IS NOT NULL
    AND ${table.wholesalePriceAmount} > 0 AND ${table.wholesalePriceAmount} NOT IN ('NaN'::numeric, 'Infinity'::numeric)
    AND ${table.wholesaleBatchCount} BETWEEN 1 AND 9999
    AND ${table.wholesaleContainer} IN ('box', 'bag', 'carton', 'net', 'package', 'unit', 'other')
    AND (${table.wholesaleContainer} = 'other') = (${table.wholesaleContainerText} IS NOT NULL)
    AND (${table.wholesaleContainerText} IS NULL OR (${table.wholesaleContainerText} = btrim(${table.wholesaleContainerText}) AND char_length(${table.wholesaleContainerText}) BETWEEN 1 AND 20))
    AND (
      (${table.wholesaleContainer} = 'unit' AND ${table.wholesalePerContainer} IS NULL)
      OR (${table.wholesaleContainer} <> 'unit' AND (${table.wholesalePerContainer} IS NOT NULL OR ${table.priceAmount} IS NULL))
    )
    AND (${table.wholesalePerContainer} IS NULL OR (${table.wholesalePerContainer} > 0 AND ${table.wholesalePerContainer} NOT IN ('NaN'::numeric, 'Infinity'::numeric)))
    AND ${table.priceUnitCode} IS NOT NULL
  )`),
]);
