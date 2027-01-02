import { getDatabase, type Database } from '../../../db/client';
import type { Locale } from '../../../i18n/config';
import { reportsEnabled } from '../../moderation/contracts/report.contract';
import {
  readOfferValidityPeriodHours,
  validateOfferValidityPeriodHours,
} from '../../offers/config/offer-lifecycle.config';
import { calculateOfferCutoff, systemClock, type Clock } from '../../offers/lifecycle/offer-lifecycle';
import { sellerRatingOf } from '../../seller-rating/application/rating-store';
import { toBuyerSellerRating, type BuyerSellerRating } from '../../seller-rating/contracts/seller-rating.contract';
import { formatMarketLocation, type FormattedMarketLocation } from '../../locations/market/format-market-location';
import { marketPartsFromColumns, type MarketLocationColumns } from '../../locations/market/markets.repository';
import type { SearchOffer } from '../contracts/search.contract';
import { findBuyerVisibleSellerPoints } from '../infrastructure/search.repository';

const MAX_SELLER_POINTS = 100;

export type BuyerSellerPoints = {
  seller: SearchOffer['seller'];
  // B-MARKET-TEXT: market (in the buyer's locale) only on a point that describes its place inside a market
  points: (Omit<Awaited<ReturnType<typeof findBuyerVisibleSellerPoints>>[number]['point'], keyof MarketLocationColumns> & { market?: FormattedMarketLocation })[];
  sellerRating?: BuyerSellerRating;
};

export async function getBuyerSellerPoints(
  sellerId: string,
  options: { database?: Database; clock?: Clock; validityPeriodHours?: number; locale?: Locale; includeRating?: boolean; includeTestMode?: boolean } = {},
): Promise<BuyerSellerPoints | null> {
  const database = options.database ?? getDatabase();
  const locale = options.locale ?? 'ru';
  const validityPeriodHours = options.validityPeriodHours === undefined
    ? readOfferValidityPeriodHours()
    : validateOfferValidityPeriodHours(options.validityPeriodHours);
  const now = (options.clock ?? systemClock)();
  const cutoff = calculateOfferCutoff(now, validityPeriodHours);
  const rows = await findBuyerVisibleSellerPoints(database, sellerId, cutoff, options.includeTestMode === true);
  const seller = rows[0]?.seller;
  if (!seller) return null;

  const points = rows.map(({ point: { marketNameRu, marketNameKk, marketCustomName, marketPavilion, marketRow, marketStall, marketLandmark, ...point } }) => {
    const market = formatMarketLocation(marketPartsFromColumns({ marketNameRu, marketNameKk, marketCustomName, marketPavilion, marketRow, marketStall, marketLandmark }), locale);
    return market ? { ...point, market } : point;
  }).sort((a, b) => (
    b.latestConfirmedAt.getTime() - a.latestConfirmedAt.getTime()
    || b.activeOffersCount - a.activeOffersCount
    || a.name.localeCompare(b.name, locale)
    || a.id.localeCompare(b.id)
  )).slice(0, MAX_SELLER_POINTS);

  const includeRating = options.includeRating ?? reportsEnabled();
  return {
    seller,
    points,
    ...(includeRating && { sellerRating: toBuyerSellerRating(await sellerRatingOf(database, seller.id, now)) }),
  };
}
