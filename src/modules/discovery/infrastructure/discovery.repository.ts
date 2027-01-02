import { formatMarketLocation } from '../../locations/market/format-market-location';
import { marketJoinCondition, marketLocationSelection, marketPartsFromColumns, markets } from '../../locations/market/markets.repository';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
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
import { pointTelegramSelection } from '../../locations/details/point-telegram-selection';
import { sellers } from '../../sellers/db/sellers.table';
import type { SearchOffer } from '../../search/contracts/search.contract';
import type { NearbyDiscoveryCandidate } from '../ranking/nearby-discovery';
import { offerWholesaleSelection } from '../../offers/wholesale/wholesale-selection';
import { formatWholesaleBatch, wholesaleFromColumns } from '../../offers/wholesale/wholesale';
import type { BuyerLocation } from '../../search/contracts/buyer-location.contract';
import { distanceMetersForRanking, EARTH_MEAN_RADIUS_METERS } from '../../search/ranking/search-ranking';
import { geoBoundingBox, type GeoBoundingBox } from '../../geo/geo-bounding-box';
import { NEARBY_LIMIT_DEFAULT } from '../config/discovery.config';

// perf-search-geo (D-1 = A): the Nearby area read in the database. The database narrows and orders; JavaScript keeps the
// last word (the exact rounded distance and the ranking), and the rows read provably hold the JavaScript top `limit`.
// PostgreSQL's libm and V8 may differ in the last bits of a trigonometric result (far below 1e-8 m away from the buyer's
// antipode), so a raw distance within a hair of x.5 m may round differently on the two sides. The database therefore
// stays conservative within a tolerance ε of every x.5 m step:
// - filter: raw distance <= radius + 0.5 + ε — every Offer JavaScript keeps is read, one farther than that never is;
// - order: ageing tier, then floor(raw + 0.5 − ε) (the lowest rounded meters JavaScript can give; for every Offer not
//   within ε of x.5 m exactly Math.round), then fresher confirmation (whole milliseconds), then Offer id.
// A page holds `limit + NEARBY_SQL_SLACK` rows. Reading stops when a page is short (the area is read completely) or when
// the last row read provably ranks after the `limit`-th Offer JavaScript keeps (nearbyWindowIsProven). Otherwise (only
// when more than NEARBY_SQL_SLACK rows at the ε band are rejected or reordered) the pages are read again from the start
// in one read-only REPEATABLE READ snapshot until that holds.
export const NEARBY_SQL_SLACK = 32;
export const NEARBY_ULP_TOLERANCE_METERS = 1e-5;
// Only radii over 19 000 km reach the antipode, where the two sides may differ by up to about 0.13 m.
const NEARBY_WIDE_RADIUS_METERS = 19_000_000;
const NEARBY_WIDE_TOLERANCE_METERS = 1;

export function nearbyToleranceMeters(radiusMeters: number): number {
  return radiusMeters >= NEARBY_WIDE_RADIUS_METERS ? NEARBY_WIDE_TOLERANCE_METERS : NEARBY_ULP_TOLERANCE_METERS;
}

export type NearbyArea = {
  buyerLocation: BuyerLocation;
  radiusMeters: number;
  ageingSince: Date;
  limit?: number;
  includeTestMode?: boolean;
};

// `complete`: every Offer inside the area was read (the full JavaScript input, as before the slice).
export type NearbyAreaWindow = { candidates: NearbyDiscoveryCandidate[]; complete: boolean };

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

// Buyer geo-visible Offers whose point may be inside the radius (the radius is bound as double precision, so any valid
// radius, also beyond the int4 range, is a plain number here).
function areaPredicate(cutoff: Date, area: NearbyArea): SQL | undefined {
  const maxMeters = area.radiusMeters + 0.5 + nearbyToleranceMeters(area.radiusMeters);
  return and(
    buyerGeoVisibleOffersPredicate(cutoff, { includeTestMode: area.includeTestMode === true }),
    boundingBoxPredicate(geoBoundingBox(area.buyerLocation, area.radiusMeters)),
    sql`${haversineMetersSql(area.buyerLocation)} <= ${maxMeters}::double precision`,
  );
}

const confirmedMilliseconds = sql`date_trunc('milliseconds', ${offers.lastConfirmedAt})`;

function ageingTierSql(area: NearbyArea): SQL<boolean> {
  return sql<boolean>`(${confirmedMilliseconds} <= ${area.ageingSince})`;
}

function lowestRoundedMetersSql(area: NearbyArea): SQL<number> {
  return sql<number>`floor(${haversineMetersSql(area.buyerLocation)} + ${0.5 - nearbyToleranceMeters(area.radiusMeters)}::double precision)`;
}

function candidateSelection() {
  return {
    id: offers.id,
    productId: offers.productId,
    title: offers.title,
    packAmount: offers.packAmount,
    packUnit: offers.packUnit,
    seller: { id: sellers.id, displayName: sellers.displayName },
    location: { id: locations.id, name: locations.name, addressText: locations.addressText, openingHours: locations.openingHours },
    locationPhoneE164: locations.phoneE164,
    locationWhatsappPhoneE164: locations.whatsappPhoneE164,
    ...pointTelegramSelection,
    locationMarket: marketLocationSelection,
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
  };
}

function candidateQuery(db: Database, locale: 'ru' | 'kk') {
  return db.select(candidateSelection()).from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .leftJoin(markets, marketJoinCondition)
    .leftJoin(offerCommentTranslations, currentCommentTranslationJoin(locale))
    .$dynamic();
}

type CandidateRow = Awaited<ReturnType<typeof candidateQuery>>[number];

function keyedCandidateQuery(db: Database, locale: 'ru' | 'kk', area: NearbyArea) {
  return db.select({ ...candidateSelection(), nearbyAgeing: ageingTierSql(area), nearbyLowestMeters: lowestRoundedMetersSql(area) })
    .from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .leftJoin(markets, marketJoinCondition)
    .leftJoin(offerCommentTranslations, currentCommentTranslationJoin(locale))
    .$dynamic();
}

type KeyedRow = Awaited<ReturnType<typeof keyedCandidateQuery>>[number];

function withoutKeys(rows: readonly KeyedRow[]): CandidateRow[] {
  return rows.map(({ nearbyAgeing, nearbyLowestMeters, ...row }) => {
    void nearbyAgeing;
    void nearbyLowestMeters;
    return row;
  });
}

function readAreaPage(db: Database, cutoff: Date, locale: 'ru' | 'kk', area: NearbyArea, offset: number, pageSize: number) {
  return keyedCandidateQuery(db, locale, area)
    .where(areaPredicate(cutoff, area))
    .orderBy(
      sql`${ageingTierSql(area)} asc`,
      sql`${lowestRoundedMetersSql(area)} asc`,
      sql`${confirmedMilliseconds} desc`,
      asc(offers.id),
    )
    .limit(pageSize)
    .offset(offset);
}

type JavaScriptKey = { ageing: boolean; meters: number; time: number; id: string };

function compareJavaScriptKeys(a: JavaScriptKey, b: JavaScriptKey): number {
  if (a.ageing !== b.ageing) return a.ageing ? 1 : -1;
  if (a.meters !== b.meters) return a.meters - b.meters;
  if (a.time !== b.time) return a.time > b.time ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

// True when no row after the last one read can rank before the `limit`-th Offer JavaScript keeps.
// An unread row u has (tier, lowest) >= (tier, lowest) of the last row and JavaScript meters >= its lowest; so it ranks
// after the N-th kept Offer n when (last tier, last lowest) > (n tier, n meters), or when they are equal and n's own
// lowest equals its meters (n then precedes the last row, and u follows it, in the same time/id order).
function nearbyWindowIsProven(rows: readonly KeyedRow[], area: NearbyArea): boolean {
  const limit = area.limit ?? NEARBY_LIMIT_DEFAULT;
  const last = rows.at(-1);
  if (last === undefined) return true;
  const kept = rows.flatMap((keyed) => {
    const { locationLatitude: latitude, locationLongitude: longitude } = keyed;
    if (latitude === null || longitude === null) return [];
    const meters = distanceMetersForRanking(area.buyerLocation, { latitude, longitude });
    if (meters > area.radiusMeters) return [];
    const time = keyed.lastConfirmedAt.getTime();
    return [{ key: { ageing: time <= area.ageingSince.getTime(), meters, time, id: keyed.id }, lowest: Number(keyed.nearbyLowestMeters) }];
  }).sort((a, b) => compareJavaScriptKeys(a.key, b.key));
  if (kept.length < limit) return false;
  const nth = kept[limit - 1];
  const lastAgeing = Boolean(last.nearbyAgeing);
  const lastLowest = Number(last.nearbyLowestMeters);
  if (lastAgeing !== nth.key.ageing) return lastAgeing && !nth.key.ageing;
  if (lastLowest !== nth.key.meters) return lastLowest > nth.key.meters;
  return nth.lowest === nth.key.meters;
}

// Nearby: the Offers inside the area, a window that provably holds the JavaScript top `limit` (see above).
export async function findNearbyAreaCandidates(
  db: Database,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
  area: NearbyArea,
  // `inSnapshot`: db is already a REPEATABLE READ transaction (withNearbySnapshot); every page is read in it.
  { inSnapshot = false }: { inSnapshot?: boolean } = {},
): Promise<NearbyAreaWindow> {
  const pageSize = (area.limit ?? NEARBY_LIMIT_DEFAULT) + NEARBY_SQL_SLACK;
  if (inSnapshot) return readProvenWindow(db, cutoff, locale, commentTranslationEnabled, area, pageSize);
  const first = await readAreaPage(db, cutoff, locale, area, 0, pageSize);
  if (first.length < pageSize || nearbyWindowIsProven(first, area)) {
    return {
      candidates: await projectCandidates(db, withoutKeys(first), locale, commentTranslationEnabled),
      complete: first.length < pageSize,
    };
  }
  return withNearbySnapshot(db, (tx) => readProvenWindow(tx, cutoff, locale, commentTranslationEnabled, area, pageSize));
}

async function readProvenWindow(
  db: Database,
  cutoff: Date,
  locale: 'ru' | 'kk',
  commentTranslationEnabled: boolean,
  area: NearbyArea,
  pageSize: number,
): Promise<NearbyAreaWindow> {
  const rows: KeyedRow[] = [];
  let complete = false;
  for (let offset = 0; ; offset += pageSize) {
    const page = await readAreaPage(db, cutoff, locale, area, offset, pageSize);
    rows.push(...page);
    if (page.length < pageSize) {
      complete = true;
      break;
    }
    if (nearbyWindowIsProven(rows, area)) break;
  }
  return { candidates: await projectCandidates(db, withoutKeys(rows), locale, commentTranslationEnabled), complete };
}

// One read-only REPEATABLE READ snapshot for several Nearby reads that must agree with each other.
export function withNearbySnapshot<T>(db: Database, read: (snapshot: Database) => Promise<T>): Promise<T> {
  return db.transaction((transaction) => read(transaction as unknown as Database), { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export type NearbyAreaLocation = { id: string; point: BuyerLocation };

// S-ROAD-DISTANCE with a partial window: the distinct points inside the radius (by the exact JavaScript distance), read
// strictly at most `maxCount + 1` (reading stops at the first point over the limit), so the caller knows whether the road
// request would exceed its destination limit.
export async function findNearbyAreaLocations(db: Database, cutoff: Date, area: NearbyArea, maxCount: number): Promise<NearbyAreaLocation[]> {
  const pageSize = maxCount + 1 + NEARBY_SQL_SLACK;
  const kept: NearbyAreaLocation[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await db.select({ id: locations.id, latitude: locations.latitude, longitude: locations.longitude })
      .from(offers)
      .innerJoin(sellers, eq(sellers.id, offers.sellerId))
      .innerJoin(locations, eq(locations.id, offers.locationId))
      .where(areaPredicate(cutoff, area))
      .groupBy(locations.id)
      .orderBy(sql`${haversineMetersSql(area.buyerLocation)} asc`, asc(locations.id))
      .limit(pageSize)
      .offset(offset);
    for (const { id, latitude, longitude } of page) {
      if (latitude === null || longitude === null) continue;
      const point = { latitude, longitude };
      if (distanceMetersForRanking(area.buyerLocation, point) > area.radiusMeters) continue;
      kept.push({ id, point });
      if (kept.length > maxCount) return kept;
    }
    if (page.length < pageSize) return kept;
  }
}

// S-ROAD-DISTANCE with a partial window: the top `limit` Offers of the given points (every one inside the radius) in the
// road order of rankNearbyOffers (ageing tier, road meters, fresher confirmation, Offer id); the road meters are integers.
export async function findNearbyOffersByRoadDistance(
  db: Database,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
  area: NearbyArea,
  roadMeters: ReadonlyMap<string, number>,
): Promise<NearbyDiscoveryCandidate[]> {
  const entries = [...roadMeters.entries()];
  if (!entries.length) return [];
  const road = sql`(case ${locations.id} ${sql.join(entries.map(([id, meters]) => sql`when ${id}::uuid then ${meters}::double precision`), sql` `)} end)`;
  const rows = await candidateQuery(db, locale)
    .where(and(
      buyerGeoVisibleOffersPredicate(cutoff, { includeTestMode: area.includeTestMode === true }),
      inArray(locations.id, entries.map(([id]) => id)),
    ))
    .orderBy(sql`${ageingTierSql(area)} asc`, sql`${road} asc`, sql`${confirmedMilliseconds} desc`, asc(offers.id))
    .limit(area.limit ?? NEARBY_LIMIT_DEFAULT);
  return projectCandidates(db, rows, locale, commentTranslationEnabled);
}

// Read-only Discovery projection. Owning modules keep lifecycle, buyer-visibility, geo and contact semantics.
// Every geo-visible Offer is read (focused projection tests; Nearby reads its area through findNearbyAreaCandidates).
export async function findVisibleDiscoveryCandidates(
  db: Database,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
  includeTestMode = false,
): Promise<NearbyDiscoveryCandidate[]> {
  const rows = await candidateQuery(db, locale)
    .where(buyerGeoVisibleOffersPredicate(cutoff, { includeTestMode }))
    .orderBy(asc(offers.id));
  return projectCandidates(db, rows, locale, commentTranslationEnabled);
}

async function projectCandidates(
  db: Database,
  rows: CandidateRow[],
  locale: 'ru' | 'kk',
  commentTranslationEnabled: boolean,
): Promise<NearbyDiscoveryCandidate[]> {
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
    locationTelegramVerifiedAt,
    locationTelegramCheckedAt,
    locationMarket,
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
    const market = formatMarketLocation(marketPartsFromColumns(locationMarket), locale);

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
        ...projectPointPublicContacts({ phoneE164: locationPhoneE164, whatsappPhoneE164: locationWhatsappPhoneE164, telegramUsername: locationTelegramUsername, telegramVerifiedAt: locationTelegramVerifiedAt, telegramCheckedAt: locationTelegramCheckedAt }, verifiedBySeller.get(rest.seller.id)),
        // B-MARKET-TEXT: the same text place inside a market as in Search (one formatter)
        ...(market ? { market } : {}),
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
