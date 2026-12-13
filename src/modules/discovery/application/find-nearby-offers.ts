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
import {
  findNearbyAreaCandidates,
  findNearbyAreaLocations,
  findNearbyOffersByRoadDistance,
  type NearbyArea,
} from '../infrastructure/discovery.repository';
import { rankNearbyOffers, selectNearbyCandidates } from '../ranking/nearby-discovery';
import { roadDistanceDestinationLimit, roadDistancesForOffers } from '../../geo/road-distances';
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
  // perf-search-geo: the database reads only the area, a window that provably holds the JavaScript top
  // NEARBY_LIMIT_DEFAULT (discovery.repository); the exact rounded JavaScript distance decides here, as before, and the
  // ranked list keeps its first NEARBY_LIMIT_DEFAULT Offers (PO D-1 = A).
  const area: NearbyArea = { buyerLocation, radiusMeters: nearbyRadiusMeters, ageingSince: ageing };
  const window = await findNearbyAreaCandidates(db, cutoff, options.locale, options.commentTranslationEnabled, area);
  let nearby = selectNearbyCandidates(window.candidates, buyerLocation, nearbyRadiusMeters);
  let roadDistances: Awaited<ReturnType<typeof roadDistancesForOffers>> = null;
  if (window.complete) {
    roadDistances = await roadDistancesForOffers(buyerLocation, nearby);
  } else {
    // S-ROAD-DISTANCE over a partial window: the road request and order stay those of the whole area. Every point inside
    // the radius is a destination (none when there are more than the limit: straight fallback, as before), and with road
    // meters the top Offers are read again in the road order. With road distances off no extra query runs.
    const maxDestinations = roadDistanceDestinationLimit();
    if (maxDestinations !== null) {
      const points = await findNearbyAreaLocations(db, cutoff, area, maxDestinations);
      if (points.length <= maxDestinations) {
        roadDistances = await roadDistancesForOffers(
          buyerLocation,
          points.map(({ id, point }) => ({ offer: { location: { id } }, locationGeo: point })),
        );
        if (roadDistances !== null) {
          const byRoad = await findNearbyOffersByRoadDistance(db, cutoff, options.locale, options.commentTranslationEnabled, area, roadDistances);
          nearby = selectNearbyCandidates(byRoad, buyerLocation, nearbyRadiusMeters);
        }
      }
    }
  }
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
