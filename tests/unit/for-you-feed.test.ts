import { describe, expect, it } from 'vitest';
import {
  FOR_YOU_OFFERS_LIMIT,
  forYouRequestSchema,
  forYouResponseSchema,
} from '../../src/modules/discovery/contracts/for-you.contract';
import { buildForYouFeed } from '../../src/modules/discovery/application/get-interest-feed';
import { favouritesReturn } from '../../src/modules/favourites/safe-return';
import { templateOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import { readActualityPolicy } from '../../src/modules/offers/actuality/actuality';
import type { SearchRankingCandidate } from '../../src/modules/search/ranking/search-ranking';

const productA = '10000000-0000-4000-8000-000000001401';
const productB = '10000000-0000-4000-8000-000000001402';
const untrackedProduct = '10000000-0000-4000-8000-000000001499';
const now = new Date('2026-12-19T12:00:00.000Z');
const policy = readActualityPolicy();
const buyerAt = { latitude: 43.238949, longitude: 76.889709 };

function offerUuid(index: number): string {
  return `40000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function makeCandidate(
  index: number,
  productId: string | null,
  confirmedMinutesAgo: number,
  geo: { latitude: number; longitude: number } | null = null,
): SearchRankingCandidate {
  const id = offerUuid(index);
  return {
    offer: {
      id,
      product: { id: productId, name: productId === productA ? 'Баранина' : 'Мёд' },
      seller: { id: '20000000-0000-4000-8000-000000001401', displayName: 'Продавец' },
      location: {
        id: `30000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        name: `Точка ${index}`,
        addressText: 'ул. Тестовая, 1',
        openingHours: templateOpeningHours(),
      },
      price: { amount: '2500', currency: 'KZT', unit: 'кг' },
      sellerComment: null,
      routeAvailable: geo !== null,
    },
    lastConfirmedAt: new Date(now.getTime() - confirmedMinutesAgo * 60_000),
    locationGeo: geo,
  };
}

describe('B-INTEREST-FEED contracts and ranking', () => {
  it('validates strict geo request payloads and rejects unknown fields', () => {
    expect(forYouRequestSchema.safeParse({ buyerLocation: buyerAt }).success).toBe(true);
    expect(forYouRequestSchema.safeParse({ buyerLocation: buyerAt, productId: productA }).success).toBe(true);
    expect(forYouRequestSchema.safeParse({ buyerLocation: buyerAt, userId: 'evil' }).success).toBe(false);
    expect(forYouRequestSchema.safeParse({ buyerLocation: { latitude: 99, longitude: 76.9 } }).success).toBe(false);
    expect(forYouRequestSchema.safeParse({}).success).toBe(false);
  });

  it('returns empty feed with 0 interests', () => {
    const feed = buildForYouFeed([], [makeCandidate(1, productA, 10)], now, policy);
    expect(feed).toEqual({ interests: [], offers: [] });
    expect(forYouResponseSchema.safeParse(feed).success).toBe(true);
  });

  it('orders by actuality DESC then offer id ASC, filters untracked/free-title offers, and counts active offers per tracked product', () => {
    const interests = [
      { product: { id: productA, name: 'Баранина' } },
      { product: { id: productB, name: 'Мёд' } },
    ];
    const candidates = [
      makeCandidate(3, productA, 60),
      makeCandidate(2, productA, 10),
      makeCandidate(1, productA, 10),
      makeCandidate(4, null, 1), // free-title, must never leak into interest feed
      makeCandidate(5, untrackedProduct, 1), // untracked product, must never leak
    ];

    const feed = buildForYouFeed(interests, candidates, now, policy);
    expect(forYouResponseSchema.safeParse(feed).success).toBe(true);
    expect(feed.interests).toEqual([
      { product: { id: productA, name: 'Баранина' }, activeOffersCount: 3 },
      { product: { id: productB, name: 'Мёд' }, activeOffersCount: 0 },
    ]);
    expect(feed.offers.map((o) => o.id)).toEqual([offerUuid(1), offerUuid(2), offerUuid(3)]);
    expect(feed.offers.every((o) => o.distanceMeters === undefined)).toBe(true);
    expect(feed.distanceBasis).toBeUndefined();
  });

  it('applies productId filter without hiding tracked interest counts and returns empty offers for untracked productId', () => {
    const interests = [
      { product: { id: productA, name: 'Баранина' } },
      { product: { id: productB, name: 'Мёд' } },
    ];
    const candidates = [
      makeCandidate(1, productA, 20),
      makeCandidate(2, productB, 10),
    ];

    const filteredB = buildForYouFeed(interests, candidates, now, policy, { productId: productB });
    expect(filteredB.interests).toEqual([
      { product: { id: productA, name: 'Баранина' }, activeOffersCount: 1 },
      { product: { id: productB, name: 'Мёд' }, activeOffersCount: 1 },
    ]);
    expect(filteredB.offers.map((o) => o.id)).toEqual([offerUuid(2)]);

    const filteredUntracked = buildForYouFeed(interests, candidates, now, policy, { productId: untrackedProduct });
    expect(filteredUntracked.interests).toHaveLength(2);
    expect(filteredUntracked.offers).toEqual([]);
  });

  it('sorts by transient distance ASC with geo-less offers last and never exposes raw coordinates', () => {
    const interests = [{ product: { id: productA, name: 'Баранина' } }];
    const far = makeCandidate(1, productA, 5, { latitude: 43.30, longitude: 76.95 });
    const near = makeCandidate(2, productA, 120, { latitude: 43.24, longitude: 76.89 });
    const noGeoNew = makeCandidate(3, productA, 1, null);
    const noGeoOld = makeCandidate(4, productA, 30, null);

    const feed = buildForYouFeed(interests, [far, noGeoOld, noGeoNew, near], now, policy, { buyerLocation: buyerAt });
    expect(forYouResponseSchema.safeParse(feed).success).toBe(true);
    expect(feed.offers.map((o) => o.id)).toEqual([offerUuid(2), offerUuid(1), offerUuid(3), offerUuid(4)]);
    expect(feed.offers[0].distanceMeters).toBeDefined();
    expect(feed.offers[1].distanceMeters).toBeDefined();
    expect(feed.offers[0].distanceMeters!).toBeLessThan(feed.offers[1].distanceMeters!);
    expect(feed.offers[2].distanceMeters).toBeUndefined();
    expect(feed.offers[3].distanceMeters).toBeUndefined();
    expect(JSON.stringify(feed)).not.toContain('43.24');
    expect(JSON.stringify(feed)).not.toContain('76.89');

    // Road distances override order when provided
    const roadDistances = new Map([
      [far.offer.location.id, 400],
      [near.offer.location.id, 900],
    ]);
    const roadFeed = buildForYouFeed(interests, [far, near, noGeoNew], now, policy, {
      buyerLocation: buyerAt,
      roadDistances,
    });
    expect(roadFeed.distanceBasis).toBe('road');
    expect(roadFeed.offers.map((o) => o.id)).toEqual([offerUuid(1), offerUuid(2), offerUuid(3)]);
    expect(roadFeed.offers[0].roadDistanceMeters).toBe(400);
    expect(roadFeed.offers[1].roadDistanceMeters).toBe(900);
  });

  it('caps offers at FOR_YOU_OFFERS_LIMIT (50) while counting all active offers per interest', () => {
    const interests = [{ product: { id: productA, name: 'Баранина' } }];
    const candidates = Array.from({ length: 65 }, (_, i) => makeCandidate(i + 1, productA, i + 1));

    const feed = buildForYouFeed(interests, candidates, now, policy);
    expect(FOR_YOU_OFFERS_LIMIT).toBe(50);
    expect(feed.offers).toHaveLength(50);
    expect(feed.interests[0].activeOffersCount).toBe(65);
    expect(feed.offers[0].id).toBe(offerUuid(1));
  });

  it('allows /for-you in the closed safe-return allowlist and rejects query/external values', () => {
    expect(favouritesReturn('/for-you')).toBe('/for-you');
    expect(favouritesReturn('/for-you?x=1')).toBeNull();
    expect(favouritesReturn('/for-you/extra')).toBeNull();
  });
});
