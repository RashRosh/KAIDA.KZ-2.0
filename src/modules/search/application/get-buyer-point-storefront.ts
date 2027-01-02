import { getDatabase, type Database } from '../../../db/client';
import {
  readOfferValidityPeriodHours,
  validateOfferValidityPeriodHours,
} from '../../offers/config/offer-lifecycle.config';
import { buyerActuality, readActualityPolicy } from '../../offers/actuality/actuality';
import { calculateOfferCutoff, systemClock, type Clock } from '../../offers/lifecycle/offer-lifecycle';
import type { Locale } from '../../../i18n/config';
import { reportsEnabled } from '../../moderation/contracts/report.contract';
import { sellerRatingOf } from '../../seller-rating/application/rating-store';
import { toBuyerSellerRating, type BuyerSellerRating } from '../../seller-rating/contracts/seller-rating.contract';
import type { SearchOffer } from '../contracts/search.contract';
import { countBuyerVisibleSellerPoints, findBuyerVisibleOffersByLocationId } from '../infrastructure/search.repository';

const MAX_STOREFRONT_OFFERS = 200;

export type BuyerPointStorefront = {
  location: SearchOffer['location'];
  seller: SearchOffer['seller'];
  routeAvailable: boolean;
  routeOfferId: string | null;
  offers: SearchOffer[];
  sellerRating?: BuyerSellerRating;
  sellerPublicPointsCount?: number;
};

// B-POINT-STOREFRONT: public read model of one trading point's storefront.
// Returns null if the point does not exist or has zero currently buyer-visible offers (PO 2026-12-02).
export async function getBuyerPointStorefront(
  locationId: string,
  options: { database?: Database; clock?: Clock; validityPeriodHours?: number; locale?: Locale; includeRating?: boolean; includeTestMode?: boolean } = {},
): Promise<BuyerPointStorefront | null> {
  const database = options.database ?? getDatabase();
  const locale = options.locale ?? 'ru';
  const validityPeriodHours = options.validityPeriodHours === undefined
    ? readOfferValidityPeriodHours()
    : validateOfferValidityPeriodHours(options.validityPeriodHours);
  const now = (options.clock ?? systemClock)();
  const cutoff = calculateOfferCutoff(now, validityPeriodHours);
  const includeTestMode = options.includeTestMode === true;
  const candidates = await findBuyerVisibleOffersByLocationId(database, locationId, cutoff, locale, undefined, includeTestMode);
  if (candidates.length === 0) return null;

  const sorted = [...candidates].sort((a, b) => {
    const timeDiff = b.lastConfirmedAt.getTime() - a.lastConfirmedAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    const nameDiff = a.offer.product.name.localeCompare(b.offer.product.name, locale);
    if (nameDiff !== 0) return nameDiff;
    return a.offer.id.localeCompare(b.offer.id);
  }).slice(0, MAX_STOREFRONT_OFFERS);

  const policy = readActualityPolicy();
  const projected: SearchOffer[] = sorted.map((candidate) => ({
    ...candidate.offer,
    actuality: buyerActuality(candidate.lastConfirmedAt, now, policy),
    lastConfirmedAt: candidate.lastConfirmedAt.toISOString(),
  }));

  const first = projected[0]!;
  const includeRating = options.includeRating ?? reportsEnabled();
  const [sellerPublicPointsCount, sellerRating] = await Promise.all([
    countBuyerVisibleSellerPoints(database, first.seller.id, cutoff, includeTestMode),
    includeRating ? sellerRatingOf(database, first.seller.id, now).then(toBuyerSellerRating) : Promise.resolve(undefined),
  ]);
  return {
    location: first.location,
    seller: first.seller,
    routeAvailable: first.routeAvailable,
    routeOfferId: first.routeAvailable ? first.id : null,
    offers: projected,
    sellerPublicPointsCount,
    ...(sellerRating !== undefined && { sellerRating }),
  };
}
