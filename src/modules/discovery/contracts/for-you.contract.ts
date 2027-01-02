import { z } from 'zod';
import { distanceBasisSchema } from '../../geo/distance-basis';
import { buyerLocationSchema } from '../../search/contracts/buyer-location.contract';
import { searchOfferSchema, searchProductIdSchema } from '../../search/contracts/search.contract';

export const FOR_YOU_OFFERS_LIMIT = 50;

export const forYouRequestSchema = z.strictObject({
  buyerLocation: buyerLocationSchema,
  productId: searchProductIdSchema.optional(),
});

export const forYouInterestSchema = z.strictObject({
  product: z.strictObject({
    id: z.uuid(),
    name: z.string(),
    nameLocale: z.enum(['ru', 'kk']).optional(),
  }),
  activeOffersCount: z.number().int().nonnegative(),
});

export const forYouResponseSchema = z.strictObject({
  interests: z.array(forYouInterestSchema),
  offers: z.array(searchOfferSchema),
  distanceBasis: distanceBasisSchema.optional(),
  testMode: z.boolean().optional(),
});

export type ForYouRequest = z.infer<typeof forYouRequestSchema>;
export type ForYouInterest = z.infer<typeof forYouInterestSchema>;
export type ForYouResponse = z.infer<typeof forYouResponseSchema>;
