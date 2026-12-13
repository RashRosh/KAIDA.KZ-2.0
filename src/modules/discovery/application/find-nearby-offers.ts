import { getDatabase, type Database } from '../../../db/client';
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
import {
  NEARBY_LIMIT_DEFAULT,
  readNearbyRadiusMeters,
  validateNearbyRadiusMeters,
} from '../config/discovery.config';
import type { NearbyResponse } from '../contracts/discovery.contract';
import { findVisibleDiscoveryCandidates } from '../infrastructure/discovery.repository';
import { rankNearbyOffers, selectNearbyCandidates } from '../ranking/nearby-discovery';
import { roadDistancesForOffers } from '../../geo/road-distances';
import { ageingSince, buyerActuality, readActualityPolicy } from '../../offers/actuality/actuality';
import type { Locale } from '../../../i18n/config';

type NearbyDiscoveryOptions = {
  clock?: Clock;
  validityPeriodHours?: number;
  nearbyRadiusMeters?: number;
  locale?: Locale;
  commentTranslationEnabled?: boolean;
};

export async function findNearbyOffers(
  input: BuyerLocation,
  database?: Database,
  options: NearbyDiscoveryOptions = {},
): Promise<NearbyResponse> {
  const buyerLocation = buyerLocationSchema.parse(input);
  const now = (options.clock ?? systemClock)();
  const validityPeriodHours = options.validityPeriodHours === undefined
    ? readOfferValidityPeriodHours()
    : validateOfferValidityPeriodHours(options.validityPeriodHours);
  const nearbyRadiusMeters = options.nearbyRadiusMeters === undefined
    ? readNearbyRadiusMeters()
    : validateNearbyRadiusMeters(options.nearbyRadiusMeters);
  const cutoff = calculateOfferCutoff(now, validityPeriodHours);
  const db = database ?? getDatabase();
  const policy = readActualityPolicy();
  const ageing = ageingSince(now, policy);
  // perf-search-geo: the database reads only the area (index box + raw distance within radius + 1 m) in the Nearby
  // order with a small slack above the limit; the exact rounded JavaScript distance decides here, as before, and the
  // ranked list keeps its first NEARBY_LIMIT_DEFAULT Offers (PO D-1 = A).
  const candidates = await findVisibleDiscoveryCandidates(db, cutoff, options.locale, options.commentTranslationEnabled, {
    buyerLocation,
    radiusMeters: nearbyRadiusMeters,
    ageingSince: ageing,
  });

  const nearby = selectNearbyCandidates(candidates, buyerLocation, nearbyRadiusMeters);
  const roadDistances = await roadDistancesForOffers(buyerLocation, nearby);
  // design-nearby (PO decision 2026-11-10, same basis as the D2 Search projection): the existing public confirmation
  // timestamp powers the minute/hour freshness badge. Raw coordinates and ranking metadata stay private.
  const decorated = nearby.map((candidate) => ({
    ...candidate,
    offer: {
      ...candidate.offer,
      actuality: buyerActuality(candidate.lastConfirmedAt, now, policy),
      lastConfirmedAt: candidate.lastConfirmedAt.toISOString(),
    },
  }));
  return {
    offers: rankNearbyOffers(decorated, ageing, roadDistances ?? undefined).slice(0, NEARBY_LIMIT_DEFAULT),
    ...(roadDistances !== null ? { distanceBasis: 'road' } : {}),
  };
}
