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
  withNearbySnapshot,
  type NearbyArea,
  type NearbyAreaLocation,
} from '../infrastructure/discovery.repository';
import { rankNearbyOffers, selectNearbyCandidates } from '../ranking/nearby-discovery';
import { roadDistanceDestinationLimit, roadDistancesForOffers } from '../../geo/road-distances';
import { ageingSince, buyerActuality, readActualityPolicy } from '../../offers/actuality/actuality';
import type { Locale } from '../../../i18n/config';

function sameLocations(current: readonly NearbyAreaLocation[], routed: readonly NearbyAreaLocation[]): boolean {
  if (current.length !== routed.length) return false;
  const key = ({ id, point }: NearbyAreaLocation) => `${id}|${point.latitude}|${point.longitude}`;
  const routedKeys = new Set(routed.map(key));
  return current.every((location) => routedKeys.has(key(location)));
}

type NearbyDiscoveryOptions = {
  clock?: Clock;
  validityPeriodHours?: number;
  nearbyRadiusMeters?: number;
  locale?: Locale;
  commentTranslationEnabled?: boolean;
  includeTestMode?: boolean;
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
  const area: NearbyArea = {
    buyerLocation,
    radiusMeters: nearbyRadiusMeters,
    ageingSince: ageing,
    includeTestMode: options.includeTestMode === true,
  };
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
          const routed = roadDistances;
          // The points may change while OSRM answers. In one snapshot: when the points inside the radius are still exactly
          // the routed ones, read the road order; otherwise drop the stale road meters and read the straight window again.
          const reread = await withNearbySnapshot(db, async (snapshot) => {
            const current = await findNearbyAreaLocations(snapshot, cutoff, area, maxDestinations);
            if (sameLocations(current, points)) {
              return { road: true, candidates: await findNearbyOffersByRoadDistance(snapshot, cutoff, options.locale, options.commentTranslationEnabled, area, routed) };
            }
            const straight = await findNearbyAreaCandidates(snapshot, cutoff, options.locale, options.commentTranslationEnabled, area, { inSnapshot: true });
            return { road: false, candidates: straight.candidates };
          });
          if (!reread.road) roadDistances = null;
          nearby = selectNearbyCandidates(reread.candidates, buyerLocation, nearbyRadiusMeters);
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
