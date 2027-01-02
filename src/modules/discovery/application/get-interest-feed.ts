import { getDatabase, type Database } from '../../../db/client';
import type { Locale } from '../../../i18n/config';
import { roadDistancesForOffers } from '../../geo/road-distances';
import type { BuyerInterest } from '../../interests/contracts/interests.contract';
import { listInterestsByUser } from '../../interests/infrastructure/interests.repository';
import { buyerActuality, readActualityPolicy, type ActualityPolicy } from '../../offers/actuality/actuality';
import {
  readOfferValidityPeriodHours,
  validateOfferValidityPeriodHours,
} from '../../offers/config/offer-lifecycle.config';
import {
  calculateOfferCutoff,
  systemClock,
  type Clock,
} from '../../offers/lifecycle/offer-lifecycle';
import { buyerLocationSchema, type BuyerLocation } from '../../search/contracts/buyer-location.contract';
import { findOffersByProductOrTitleWords } from '../../search/infrastructure/search.repository';
import {
  distanceMetersForRanking,
  type SearchRankingCandidate,
} from '../../search/ranking/search-ranking';
import {
  FOR_YOU_OFFERS_LIMIT,
  type ForYouResponse,
} from '../contracts/for-you.contract';

type BuildForYouOptions = {
  buyerLocation?: BuyerLocation;
  productId?: string;
  limit?: number;
  roadDistances?: ReadonlyMap<string, number> | null;
};

type InterestFeedOptions = {
  clock?: Clock;
  validityPeriodHours?: number;
  buyerLocation?: BuyerLocation;
  productId?: string;
  locale?: Locale;
  commentTranslationEnabled?: boolean;
  limit?: number;
  includeTestMode?: boolean;
};

function compareOfferId(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareFreshnessThenId(a: SearchRankingCandidate, b: SearchRankingCandidate): number {
  const diff = b.lastConfirmedAt.getTime() - a.lastConfirmedAt.getTime();
  if (diff !== 0) return diff;
  return compareOfferId(a.offer.id, b.offer.id);
}

export function buildForYouFeed(
  interests: readonly BuyerInterest[],
  candidates: readonly SearchRankingCandidate[],
  now: Date,
  policy: ActualityPolicy,
  options: BuildForYouOptions = {},
): ForYouResponse {
  if (interests.length === 0) {
    return { interests: [], offers: [] };
  }

  const trackedIds = new Set(interests.map((interest) => interest.product.id));
  const trackedCandidates = candidates.filter(
    (candidate) => candidate.offer.product.id !== null && trackedIds.has(candidate.offer.product.id),
  );

  const counts = new Map<string, number>();
  for (const candidate of trackedCandidates) {
    const productId = candidate.offer.product.id;
    if (productId !== null) {
      counts.set(productId, (counts.get(productId) ?? 0) + 1);
    }
  }

  const countedInterests = interests.map((interest) => ({
    product: interest.product,
    activeOffersCount: counts.get(interest.product.id) ?? 0,
  }));

  const selectedCandidates = options.productId === undefined
    ? trackedCandidates
    : trackedCandidates.filter((candidate) => candidate.offer.product.id === options.productId);

  const buyerLocation = options.buyerLocation;
  const roadDistances = buyerLocation ? (options.roadDistances ?? null) : null;

  const measured = selectedCandidates.map((candidate) => {
    const straightMeters = buyerLocation && candidate.locationGeo !== null
      ? distanceMetersForRanking(buyerLocation, candidate.locationGeo)
      : null;
    const roadMeters = roadDistances !== null && candidate.locationGeo !== null
      ? (roadDistances.get(candidate.offer.location.id) ?? null)
      : null;
    const sortDistance = roadDistances !== null ? roadMeters : straightMeters;
    return { candidate, straightMeters, roadMeters, sortDistance };
  });

  measured.sort((a, b) => {
    if (buyerLocation) {
      if (a.sortDistance === null && b.sortDistance === null) {
        return compareFreshnessThenId(a.candidate, b.candidate);
      }
      if (a.sortDistance === null) return 1;
      if (b.sortDistance === null) return -1;
      const byDistance = a.sortDistance - b.sortDistance;
      if (byDistance !== 0) return byDistance;
    }
    return compareFreshnessThenId(a.candidate, b.candidate);
  });

  const limit = options.limit ?? FOR_YOU_OFFERS_LIMIT;
  const offers = measured.slice(0, limit).map(({ candidate, straightMeters, roadMeters }) => ({
    ...candidate.offer,
    actuality: buyerActuality(candidate.lastConfirmedAt, now, policy),
    lastConfirmedAt: candidate.lastConfirmedAt.toISOString(),
    ...(buyerLocation && straightMeters !== null ? { distanceMeters: straightMeters } : {}),
    ...(roadDistances !== null && roadMeters !== null ? { roadDistanceMeters: roadMeters } : {}),
  }));

  return {
    interests: countedInterests,
    offers,
    ...(roadDistances !== null ? { distanceBasis: 'road' as const } : {}),
  };
}

export async function getInterestFeed(
  userId: string,
  database?: Database,
  options: InterestFeedOptions = {},
): Promise<ForYouResponse> {
  const buyerLocation = options.buyerLocation === undefined
    ? undefined
    : buyerLocationSchema.parse(options.buyerLocation);
  const now = (options.clock ?? systemClock)();
  const validityPeriodHours = options.validityPeriodHours === undefined
    ? readOfferValidityPeriodHours()
    : validateOfferValidityPeriodHours(options.validityPeriodHours);
  const cutoff = calculateOfferCutoff(now, validityPeriodHours);
  const locale = options.locale ?? 'ru';
  const db = database ?? getDatabase();
  const policy = readActualityPolicy();

  // Strictly explicit buyer_interests of the authenticated User; zero hidden profiling or search_events writes.
  const interests = await listInterestsByUser(db, userId, locale);
  if (interests.length === 0) {
    return { interests: [], offers: [] };
  }

  const productIds = interests.map((interest) => interest.product.id);
  const candidates = await findOffersByProductOrTitleWords(
    db,
    { productIds, words: [] },
    cutoff,
    locale,
    options.commentTranslationEnabled,
    options.includeTestMode === true,
  );

  let roadDistances: ReadonlyMap<string, number> | null = null;
  if (buyerLocation) {
    const distanceScope = options.productId === undefined
      ? candidates
      : candidates.filter((candidate) => candidate.offer.product.id === options.productId);
    roadDistances = await roadDistancesForOffers(buyerLocation, distanceScope);
  }

  return buildForYouFeed(interests, candidates, now, policy, {
    buyerLocation,
    productId: options.productId,
    limit: options.limit,
    roadDistances,
  });
}
