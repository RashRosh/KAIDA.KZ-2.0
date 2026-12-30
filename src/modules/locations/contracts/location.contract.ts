import { z } from 'zod';
import { pointDetailsInputSchema } from '../details/point-details.contract';
import { addressDirectoryEntryIdSchema } from '../../address-directory/contracts/address-directory.contract';

export const LOCATION_TYPES = ['market', 'shop', 'pavilion', 'home', 'other'] as const;

export const locationTypeSchema = z.enum(LOCATION_TYPES);

// B-MARKET-TEXT: the point types that may describe a place inside a market (D-2 = A).
export const MARKET_LOCATION_TYPES = ['market', 'pavilion'] as const satisfies readonly (typeof LOCATION_TYPES)[number][];

// An optional text of the Seller: trimmed; an empty text or null clears the field, an omitted field is left as saved.
function optionalMarketText(max: number) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z.string().trim().min(1).max(max).nullable(),
  ).optional();
}

export const locationIdentitySchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: locationTypeSchema,
  addressText: z.string().trim().min(1).max(500),
  addressDirectoryEntryId: addressDirectoryEntryIdSchema.optional(),
  // B-MARKET-TEXT: a KAIDA directory market, or (D-1 = A) the name of another market kept only on this point.
  marketId: z.uuid().nullable().optional(),
  customMarketName: optionalMarketText(120),
  marketPavilion: optionalMarketText(60),
  marketRow: optionalMarketText(40),
  marketStall: optionalMarketText(40),
  marketLandmark: optionalMarketText(200),
}).strict().refine(
  (input) => !(input.marketId && input.customMarketName),
  { message: 'Choose a directory market or another market, not both', path: ['customMarketName'] },
);

export const locationGeoSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
}).strict();

export const locationSaveSchema = locationIdentitySchema.safeExtend({
  geo: locationGeoSchema.nullable().optional(),
  details: pointDetailsInputSchema.optional(),
  clientRequestId: z.uuid().optional(),
});
export type LocationSaveInput = z.infer<typeof locationSaveSchema>;

export type LocationType = z.infer<typeof locationTypeSchema>;
export type LocationGeo = z.infer<typeof locationGeoSchema>;
export type LocationIdentityInput = z.infer<typeof locationIdentitySchema>;

// B-MARKET-TEXT: what the Seller saved about the place inside a market (null on a point without any of it).
export type LocationMarketView = {
  marketId: string | null;
  customName: string | null;
  pavilion: string | null;
  row: string | null;
  stall: string | null;
  landmark: string | null;
};

export type LocationView = {
  id: string;
  name: string;
  addressText: string;
  type: LocationType;
  geo: LocationGeo | null;
  // set on every point read from the database; null when nothing about a market is saved
  market?: LocationMarketView | null;
};
