import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { locations } from '../../locations/db/locations.table';
import { offers } from '../../offers/db/offers.table';
import { formatPriceUnit, priceUnitFromColumns } from '../../offers/price-unit/price-unit';
import { formatPack, packFromColumns } from '../../offers/pack/pack';
import { offerCoverPhotoIdSelection } from '../../offers/infrastructure/offer-cover-photo.projection';
import { buyerGeoVisibleOffersPredicate } from '../../offers/visibility/buyer-offer-visibility';
import { offerCommentTranslations } from '../../offers/db/offer-comment-translations.table';
import {
  currentCommentTranslationJoin,
  currentCommentTranslationSelection,
  projectBuyerCommentTranslation,
} from '../../offers/translation/buyer-comment-translation.projection';
import { isSellerCommentTranslationEnabled } from '../../offers/translation/seller-comment-translation.config';
import { findCatalogProductNamesByIds } from '../../catalog/infrastructure/products.repository';
import { resolveBuyerOfferTitle } from '../../catalog/projection/localized-product-name';
import { findVerifiedPhonesBySellers } from '../../locations/details/point-details.repository';
import { projectPointPublicContacts } from '../../locations/details/point-public-contacts';
import { sellers } from '../../sellers/db/sellers.table';
import type { SearchOffer } from '../../search/contracts/search.contract';
import type { NearbyDiscoveryCandidate } from '../ranking/nearby-discovery';
import { offerWholesaleSelection } from '../../offers/wholesale/wholesale-selection';
import { formatWholesaleBatch, wholesaleFromColumns } from '../../offers/wholesale/wholesale';
import type { BuyerLocation } from '../../search/contracts/buyer-location.contract';
import { EARTH_MEAN_RADIUS_METERS } from '../../search/ranking/search-ranking';
import { geoBoundingBox, type GeoBoundingBox } from '../../geo/geo-bounding-box';
import { NEARBY_LIMIT_DEFAULT } from '../config/discovery.config';

// perf-search-geo (D-1 = A): the Nearby area read in the database. The database narrows and orders; JavaScript keeps the
// last word. PostgreSQL's libm and V8 may differ in the last bit of a trigonometric result, so a distance that is
// x.5 m in one can round the other way in the other. The SQL filter therefore keeps every Offer whose raw Haversine
// distance is at most `radiusMeters + 1` m (never losing an Offer the exact JavaScript filter keeps), orders fresh
// before ageing, then by raw distance, fresher confirmation and Offer id, and reads `limit + NEARBY_SQL_SLACK` rows.
// findNearbyOffers then applies the exact rounded filter, ranks and keeps the first `limit`.
export const NEARBY_SQL_SLACK = 32;
export const NEARBY_SQL_DISTANCE_SLACK_METERS = 1;

export type NearbyArea = {
  buyerLocation: BuyerLocation;
  radiusMeters: number;
  ageingSince: Date;
  limit?: number;
};

function radians(value: SQL): SQL {
  return sql`(${value} * pi() / 180)`;
}

// The SQL twin of haversineDistanceMeters(buyer, location) (raw float meters), written in the same order of operations.
export function haversineMetersSql(buyer: BuyerLocation): SQL<number> {
  const buyerLatitude = sql`${buyer.latitude}::double precision`;
  const buyerLongitude = sql`${buyer.longitude}::double precision`;
  const sinLatitude = sql`sin(${radians(sql`(${locations.latitude} - ${buyerLatitude})`)} / 2)`;
  const sinLongitude = sql`sin(${radians(sql`(${locations.longitude} - ${buyerLongitude})`)} / 2)`;
  const rawA = sql`(${sinLatitude} * ${sinLatitude} + cos(${radians(buyerLatitude)}) * cos(${radians(sql`${locations.latitude}`)}) * ${sinLongitude} * ${sinLongitude})`;
  const a = sql`least(1::double precision, greatest(0::double precision, ${rawA}))`;
  return sql<number>`(${EARTH_MEAN_RADIUS_METERS}::double precision * (2 * atan2(sqrt(${a}), sqrt(1 - ${a}))))`;
}

function boundingBoxPredicate(box: GeoBoundingBox): SQL {
  const latitude = sql`${locations.latitude} between ${box.minLatitude}::double precision and ${box.maxLatitude}::double precision`;
  const { longitude } = box;
  if (longitude.kind === 'all') return latitude;
  if (longitude.kind === 'range') {
    return sql`${latitude} and ${locations.longitude} between ${longitude.min}::double precision and ${longitude.max}::double precision`;
  }
  return sql`${latitude} and (${locations.longitude} >= ${longitude.min}::double precision or ${locations.longitude} <= ${longitude.max}::double precision)`;
}

// Read-only Discovery projection. Owning modules keep lifecycle, buyer-visibility, geo and contact semantics.
// Without an area every geo-visible Offer is read (kept for focused projection tests; Nearby always passes its area).
export async function findVisibleDiscoveryCandidates(
  db: Database,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
  area?: NearbyArea,
): Promise<NearbyDiscoveryCandidate[]> {
  const query = db.select({
    id: offers.id,
    productId: offers.productId,
    title: offers.title,
    packAmount: offers.packAmount,
    packUnit: offers.packUnit,
    seller: { id: sellers.id, displayName: sellers.displayName },
    location: { id: locations.id, name: locations.name, addressText: locations.addressText, openingHours: locations.openingHours },
    locationPhoneE164: locations.phoneE164,
    locationWhatsappPhoneE164: locations.whatsappPhoneE164,
    locationTelegramUsername: locations.telegramUsername,
    priceAmount: offers.priceAmount,
    priceCurrency: offers.priceCurrency,
    priceUnitCode: offers.priceUnitCode,
    priceUnitValue: offers.priceUnitValue,
    ...offerWholesaleSelection,
    sellerComment: offers.sellerComment,
    coverPhotoId: offerCoverPhotoIdSelection,
    ...currentCommentTranslationSelection,
    lastConfirmedAt: offers.lastConfirmedAt,
    locationLatitude: locations.latitude,
    locationLongitude: locations.longitude,
  }).from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .leftJoin(offerCommentTranslations, currentCommentTranslationJoin(locale))
    .$dynamic();
  let rows;
  if (area === undefined) {
    rows = await query.where(buyerGeoVisibleOffersPredicate(cutoff)).orderBy(asc(offers.id));
  } else {
    const distance = haversineMetersSql(area.buyerLocation);
    // the radius is bound as double precision: any valid radius (also beyond the int4 range) is a plain number here
    const maxMeters = area.radiusMeters + NEARBY_SQL_DISTANCE_SLACK_METERS;
    rows = await query
      .where(and(
        buyerGeoVisibleOffersPredicate(cutoff),
        boundingBoxPredicate(geoBoundingBox(area.buyerLocation, area.radiusMeters)),
        sql`${distance} <= ${maxMeters}::double precision`,
      ))
      // JavaScript compares the confirmation time in whole milliseconds; the database order does the same.
      .orderBy(
        sql`(date_trunc('milliseconds', ${offers.lastConfirmedAt}) <= ${area.ageingSince}) asc`,
        sql`${distance} asc`,
        sql`date_trunc('milliseconds', ${offers.lastConfirmedAt}) desc`,
        asc(offers.id),
      )
      .limit((area.limit ?? NEARBY_LIMIT_DEFAULT) + NEARBY_SQL_SLACK);
  }

  const [verifiedBySeller, catalogNamesByProduct] = await Promise.all([
    findVerifiedPhonesBySellers(db, [...new Set(rows.map((row) => row.seller.id))]),
    findCatalogProductNamesByIds(db, rows.map((row) => row.productId).filter((id): id is string => id !== null)),
  ]);

  return rows.map(({
    priceAmount,
    priceCurrency,
    priceUnitCode,
    priceUnitValue,
    locationPhoneE164,
    locationWhatsappPhoneE164,
    locationTelegramUsername,
    lastConfirmedAt,
    locationLatitude,
    locationLongitude,
    productId,
    title,
    packAmount,
    packUnit,
    commentTranslationStatus,
    commentTranslationText,
    commentTranslationSourceLanguage,
    coverPhotoId,
    wholesalePriceAmount,
    wholesaleBatchCount,
    wholesaleContainer,
    wholesaleContainerText,
    wholesalePerContainer,
    ...rest
  }) => {
    const wholesale = wholesaleFromColumns({ wholesalePriceAmount, wholesaleBatchCount, wholesaleContainer, wholesaleContainerText, wholesalePerContainer });
    if (priceAmount !== null ? priceCurrency !== 'KZT' : (priceCurrency !== null || wholesale === null)) {
      throw new Error('Buyer-visible Offer has invalid price');
    }
    const pack = formatPack(packFromColumns(packAmount, packUnit), locale);
    const unit = formatPriceUnit(priceUnitFromColumns(priceUnitCode, priceUnitValue), locale);

    const resolvedTitle = resolveBuyerOfferTitle(
      { title, productId, catalogNames: productId ? catalogNamesByProduct.get(productId) ?? null : null },
      locale,
    );
    const offer: SearchOffer = {
      ...rest,
      // B-CATNAME-LOCALE: catalog-linked cards display in the buyer's locale; unlinked cards keep the Seller's wording.
      product: {
        id: productId,
        name: resolvedTitle.name,
        ...(resolvedTitle.nameLocale ? { nameLocale: resolvedTitle.nameLocale } : {}),
      },
      ...(pack === null ? {} : { pack }),
      location: {
        ...rest.location,
        ...projectPointPublicContacts({ phoneE164: locationPhoneE164, whatsappPhoneE164: locationWhatsappPhoneE164, telegramUsername: locationTelegramUsername }, verifiedBySeller.get(rest.seller.id)),
      },
      price: priceAmount === null ? null : { amount: priceAmount, currency: 'KZT', unit },
      // wholesale-price / wholesale-only: the same line as in Search
      ...(wholesale === null ? {} : {
        wholesale: {
          amount: wholesale.amount,
          currency: 'KZT' as const,
          ...(priceAmount === null ? { unit } : {}),
          batch: formatWholesaleBatch(wholesale, unit, locale),
        },
      }),
      // Nearby requires complete Location coordinates (geo overlay), so the route capability is always available here.
      routeAvailable: true,
      ...(coverPhotoId ? { coverPhotoId } : {}),
    };
    const sellerCommentTranslation = projectBuyerCommentTranslation({
      enabled: commentTranslationEnabled,
      locale,
      sellerComment: rest.sellerComment,
      status: commentTranslationStatus,
      translatedText: commentTranslationText,
      detectedSourceLanguage: commentTranslationSourceLanguage,
    });
    if (sellerCommentTranslation) offer.sellerCommentTranslation = sellerCommentTranslation;

    const locationGeo = locationLatitude === null || locationLongitude === null
      ? null
      : { latitude: locationLatitude, longitude: locationLongitude };

    return { offer, lastConfirmedAt, locationGeo };
  });
}
