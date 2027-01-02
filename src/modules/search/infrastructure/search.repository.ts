import { and, asc, count, countDistinct, desc, eq, inArray, max, or, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { sellers } from '../../sellers/db/sellers.table';
import { findCatalogProductNamesByIds } from '../../catalog/infrastructure/products.repository';
import { resolveBuyerOfferTitle } from '../../catalog/projection/localized-product-name';
import type { SearchExample } from '../contracts/search.contract';
import { findVerifiedPhonesBySellers } from '../../locations/details/point-details.repository';
import { locations } from '../../locations/db/locations.table';
import { marketJoinCondition, marketLocationSelection, marketPartsFromColumns, markets } from '../../locations/market/markets.repository';
import { offers } from '../../offers/db/offers.table';
import { offerCoverPhotoIdSelection } from '../../offers/infrastructure/offer-cover-photo.projection';
import { buyerVisibleOffersPredicate } from '../../offers/visibility/buyer-offer-visibility';
import { offerCommentTranslations } from '../../offers/db/offer-comment-translations.table';
import {
  currentCommentTranslationJoin,
  currentCommentTranslationSelection,
  projectBuyerCommentTranslation,
} from '../../offers/translation/buyer-comment-translation.projection';
import { isSellerCommentTranslationEnabled } from '../../offers/translation/seller-comment-translation.config';
import type { SearchRankingCandidate } from '../ranking/search-ranking';
import { getWordFormDictionary } from '../word-forms/word-forms';
import { projectBuyerOffer } from '../projection/buyer-offer-projection';
import { offerWholesaleSelection } from '../../offers/wholesale/wholesale-selection';
import { wholesaleFromColumns } from '../../offers/wholesale/wholesale';
import { pointTelegramSelection } from '../../locations/details/point-telegram-selection';

// A read projection across the four owning modules; lifecycle and buyer-visibility semantics stay outside Search.
// S9 private ranking metadata remains beside, never inside, the public SearchOffer payload.
// seller-showcase-editor: Offers linked to the resolved catalog product, or whose own title has every query word as
// the start of one of its words or is one of the reviewed forms of a word of the title
// (words are already normalized: letters and digits only).
export async function findOffersByProductOrTitleWords(
  db: Database,
  match: { productIds: string[]; words: string[] },
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
  includeTestMode = false,
): Promise<SearchRankingCandidate[]> {
  return findBuyerVisibleOffers(db, match, cutoff, locale, commentTranslationEnabled, includeTestMode);
}


// search-word-forms: a query word matches by prefix (as before) OR, when the reviewed dictionary knows it, when the title
// has exactly one of the forms of its group. A word outside the dictionary matches by prefix only; every word is required.
// No locale takes part here.
// perf-search-geo (0038): the prefix test is written on the same expression as the partial pg_trgm index
// (' ' || title_search), and the form test reads offers.search_groups — the sorted word_form_groups of the title words,
// kept in step by a trigger and the runtime word-form sync — through its GIN index. A title holds a form of the group
// exactly when its search_groups contains the group, so the result is the one of the former word-array test.
// Words are letters and digits only (searchWords); LIKE metacharacters are still escaped.
function escapeLike(word: string): string {
  return word.replace(/[\\%_]/gu, (char) => `\\${char}`);
}

function wordMatch(word: string): SQL {
  const prefix = sql`(' ' || ${offers.titleSearch}) like ${`% ${escapeLike(word)}%`}`;
  const group = getWordFormDictionary().groupOf(word);
  if (group === null) return prefix;
  return sql`(${prefix} or ${offers.searchGroups} @> array[${group}]::text[])`;
}

export function titleWordsMatch(words: string[]): SQL | undefined {
  if (words.length === 0) return undefined;
  return and(...words.map(wordMatch));
}

function productOrWords(filter: { productIds: string[]; words: string[] }): SQL {
  const conditions = [
    filter.productIds.length === 0 ? undefined : inArray(offers.productId, filter.productIds),
    titleWordsMatch(filter.words),
  ].filter((condition): condition is SQL => condition !== undefined);
  return conditions.length === 0 ? sql`false` : or(...conditions)!;
}

// The same buyer projection for the buyer Offer page: one Offer, same visibility policy, never a hidden one.
export async function findBuyerVisibleOfferById(
  db: Database,
  offerId: string,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
  includeTestMode = false,
): Promise<SearchRankingCandidate | null> {
  const rows = await findBuyerVisibleOffers(db, { offerId }, cutoff, locale, commentTranslationEnabled, includeTestMode);
  return rows[0] ?? null;
}

// B-POINT-STOREFRONT: all currently buyer-visible offers of one exact Location (same visibility and privacy rules).
export async function findBuyerVisibleOffersByLocationId(
  db: Database,
  locationId: string,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
  includeTestMode = false,
): Promise<SearchRankingCandidate[]> {
  return findBuyerVisibleOffers(db, { locationId }, cutoff, locale, commentTranslationEnabled, includeTestMode);
}

export function findBuyerVisibleSellerPoints(db: Database, sellerId: string, cutoff: Date, includeTestMode = false) {
  return db.select({
    seller: { id: sellers.id, displayName: sellers.displayName },
    point: {
      id: locations.id,
      name: locations.name,
      addressText: locations.addressText,
      openingHours: locations.openingHours,
      ...marketLocationSelection,
      activeOffersCount: count(),
      latestConfirmedAt: max(offers.lastConfirmedAt).mapWith(offers.lastConfirmedAt),
    },
  }).from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .leftJoin(markets, marketJoinCondition)
    .where(and(
      eq(offers.sellerId, sellerId),
      eq(locations.sellerId, sellerId),
      buyerVisibleOffersPredicate(cutoff, { includeTestMode }),
    ))
    .groupBy(locations.id, sellers.id, markets.id);
}

// UI-30-02: lightweight read-only count of distinct public points for a seller with active visible offers.
export async function countBuyerVisibleSellerPoints(
  db: Database,
  sellerId: string,
  cutoff: Date,
  includeTestMode = false,
): Promise<number> {
  const [row] = await db.select({
    pointsCount: countDistinct(offers.locationId),
  }).from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .where(and(
      eq(offers.sellerId, sellerId),
      eq(locations.sellerId, sellerId),
      buyerVisibleOffersPredicate(cutoff, { includeTestMode }),
    ));
  return Number(row?.pointsCount ?? 0);
}

// UI-25-01/02/03: read-only live search examples backed strictly by currently buyer-visible non-test offers (zero invented stock/counts).
export async function findLiveSearchExamples(
  db: Database,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  limit = 5,
): Promise<SearchExample[]> {
  const capped = Math.max(0, Math.min(limit, 5));
  if (capped === 0) return [];
  const rows = await db.select({
    productId: offers.productId,
    title: offers.title,
    latestConfirmedAt: max(offers.lastConfirmedAt).mapWith(offers.lastConfirmedAt),
  }).from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .where(buyerVisibleOffersPredicate(cutoff, { includeTestMode: false }))
    .groupBy(offers.productId, offers.title)
    .orderBy(desc(max(offers.lastConfirmedAt)), asc(offers.title))
    .limit(25);

  if (rows.length === 0) return [];

  const catalogNamesByProduct = await findCatalogProductNamesByIds(
    db,
    rows.map((row) => row.productId).filter((id): id is string => id !== null),
  );

  const examples: SearchExample[] = [];
  const seenKeys = new Set<string>();
  for (const row of rows) {
    if (examples.length >= capped) break;
    const resolved = resolveBuyerOfferTitle(
      {
        title: row.title,
        productId: row.productId,
        catalogNames: row.productId ? catalogNamesByProduct.get(row.productId) ?? null : null,
      },
      locale,
    );
    const label = resolved.name.trim();
    if (!label) continue;
    const dedupeKey = row.productId ? `p:${row.productId}` : `t:${label.toLocaleLowerCase()}`;
    const labelKey = `l:${label.toLocaleLowerCase()}`;
    if (seenKeys.has(dedupeKey) || seenKeys.has(labelKey)) continue;
    seenKeys.add(dedupeKey);
    seenKeys.add(labelKey);
    examples.push({
      label,
      query: label,
      ...(row.productId ? { productId: row.productId } : {}),
      ...(resolved.nameLocale ? { nameLocale: resolved.nameLocale } : {}),
    });
  }
  return examples;
}

async function findBuyerVisibleOffers(
  db: Database,
  filter: { productIds: string[]; words: string[] } | { offerId: string } | { locationId: string },
  cutoff: Date,
  locale: 'ru' | 'kk',
  commentTranslationEnabled: boolean,
  includeTestMode = false,
): Promise<SearchRankingCandidate[]> {
  const rows = await db.select({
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
  }).from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .leftJoin(markets, marketJoinCondition)
    .leftJoin(offerCommentTranslations, currentCommentTranslationJoin(locale))
    .where(and(
      'offerId' in filter
        ? eq(offers.id, filter.offerId)
        : 'locationId' in filter
          ? eq(offers.locationId, filter.locationId)
          : productOrWords(filter),
      buyerVisibleOffersPredicate(cutoff, { includeTestMode }),
    ))
    .orderBy(asc(offers.id));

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
    productId: selectedProductId,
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

    // the buyer's public view of the Offer: one pure projection shared with the Seller's pre-publication preview
    const { offer, locationGeo } = projectBuyerOffer({
      id: rest.id,
      productId: selectedProductId,
      title,
      catalogNames: selectedProductId ? catalogNamesByProduct.get(selectedProductId) ?? null : null,
      packAmount,
      packUnit,
      seller: rest.seller,
      location: rest.location,
      locationPhoneE164,
      locationWhatsappPhoneE164,
      locationTelegramUsername,
      locationTelegramVerifiedAt,
      locationTelegramCheckedAt,
      locationMarket: marketPartsFromColumns(locationMarket),
      verifiedPhones: verifiedBySeller.get(rest.seller.id),
      priceAmount,
      priceUnitCode,
      priceUnitValue,
      wholesale,
      sellerComment: rest.sellerComment,
      coverPhotoId: coverPhotoId ?? null,
      locationLatitude,
      locationLongitude,
    }, locale);
    const sellerCommentTranslation = projectBuyerCommentTranslation({
      enabled: commentTranslationEnabled,
      locale,
      sellerComment: rest.sellerComment,
      status: commentTranslationStatus,
      translatedText: commentTranslationText,
      detectedSourceLanguage: commentTranslationSourceLanguage,
    });
    if (sellerCommentTranslation) offer.sellerCommentTranslation = sellerCommentTranslation;

    return { offer, sellerTitle: title, lastConfirmedAt, locationGeo };
  });
}
