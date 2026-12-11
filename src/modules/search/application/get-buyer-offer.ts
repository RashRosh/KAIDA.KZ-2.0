import { getDatabase, type Database } from '../../../db/client';
import {
  readOfferValidityPeriodHours,
  validateOfferValidityPeriodHours,
} from '../../offers/config/offer-lifecycle.config';
import { findOfferPhotoIds } from '../../offers/infrastructure/offers.repository';
import { buyerActuality, readActualityPolicy } from '../../offers/actuality/actuality';
import { calculateOfferCutoff, systemClock, type Clock } from '../../offers/lifecycle/offer-lifecycle';
import type { Locale } from '../../../i18n/config';
import { reportsEnabled } from '../../moderation/contracts/report.contract';
import { sellerRatingOf } from '../../seller-rating/application/rating-store';
import { toBuyerSellerRating, type BuyerSellerRating } from '../../seller-rating/contracts/seller-rating.contract';
import type { SearchOffer } from '../contracts/search.contract';
import { findBuyerVisibleOfferById } from '../infrastructure/search.repository';

export type BuyerOfferPage = SearchOffer & {
  photos: { id: string }[];
  lastConfirmedAt: string;
  sellerRating?: BuyerSellerRating;
};

// Read model of the buyer Offer page. Returns null for anything Search would not show right now.
export async function getBuyerOffer(
  offerId: string,
  options: { database?: Database; clock?: Clock; validityPeriodHours?: number; locale?: Locale; includeRating?: boolean } = {},
): Promise<BuyerOfferPage | null> {
  const database = options.database ?? getDatabase();
  const validityPeriodHours = options.validityPeriodHours === undefined
    ? readOfferValidityPeriodHours()
    : validateOfferValidityPeriodHours(options.validityPeriodHours);
  const now = (options.clock ?? systemClock)();
  const cutoff = calculateOfferCutoff(now, validityPeriodHours);
  const candidate = await findBuyerVisibleOfferById(database, offerId, cutoff, options.locale ?? 'ru');
  if (!candidate) return null;
  const photoIds = await findOfferPhotoIds(database, offerId);
  const includeRating = options.includeRating ?? reportsEnabled();
  return {
    ...candidate.offer,
    actuality: buyerActuality(candidate.lastConfirmedAt, now, readActualityPolicy()),
    photos: photoIds.map((id) => ({ id })),
    lastConfirmedAt: candidate.lastConfirmedAt.toISOString(),
    ...(includeRating && { sellerRating: toBuyerSellerRating(await sellerRatingOf(database, candidate.offer.seller.id, now)) }),
  };
}
