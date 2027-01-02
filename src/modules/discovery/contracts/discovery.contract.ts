import { z } from 'zod';
import { buyerLocationSchema } from '../../search/contracts/buyer-location.contract';
import { searchOfferSchema } from '../../search/contracts/search.contract';
import { distanceBasisSchema } from '../../geo/distance-basis';

export const nearbyRequestSchema = z.strictObject({
  buyerLocation: buyerLocationSchema,
});

export const discoveryOfferSchema = searchOfferSchema.safeExtend({
  distanceMeters: z.number().int().nonnegative(),
});

export const nearbyResponseSchema = z.strictObject({
  offers: z.array(discoveryOfferSchema),
  distanceBasis: distanceBasisSchema.optional(),
  testMode: z.boolean().optional(),
});

export type NearbyRequest = z.infer<typeof nearbyRequestSchema>;
export type DiscoveryOffer = z.infer<typeof discoveryOfferSchema>;
export type NearbyResponse = z.infer<typeof nearbyResponseSchema>;
