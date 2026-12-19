import { MARKET_LOCATION_TYPES, type LocationIdentityInput, type LocationMarketView, type LocationType } from '../contracts/location.contract';

// B-MARKET-TEXT §3.1: the market columns a point write stores. The place inside a market belongs to the point (never the
// Offer, never the directory). A shop, home or other point keeps no market data at all; for a market or pavilion point an
// omitted field is left out (an update keeps the saved value) and null clears it.

export type LocationMarketColumns = {
  marketId?: string | null;
  marketCustomName?: string | null;
  marketPavilion?: string | null;
  marketRow?: string | null;
  marketStall?: string | null;
  marketLandmark?: string | null;
};

const CLEARED: Required<LocationMarketColumns> = {
  marketId: null,
  marketCustomName: null,
  marketPavilion: null,
  marketRow: null,
  marketStall: null,
  marketLandmark: null,
};

export function isMarketLocationType(type: LocationType): boolean {
  return (MARKET_LOCATION_TYPES as readonly LocationType[]).includes(type);
}

export function marketColumnsFor(input: LocationIdentityInput): LocationMarketColumns {
  if (!isMarketLocationType(input.type)) return { ...CLEARED };
  const columns: LocationMarketColumns = {};
  // a directory market and another market's name never stay together: choosing one drops the other
  if (input.marketId !== undefined) {
    columns.marketId = input.marketId;
    if (input.marketId !== null) columns.marketCustomName = null;
  }
  if (input.customMarketName !== undefined) {
    columns.marketCustomName = input.customMarketName;
    if (input.customMarketName !== null) columns.marketId = null;
  }
  if (input.marketPavilion !== undefined) columns.marketPavilion = input.marketPavilion;
  if (input.marketRow !== undefined) columns.marketRow = input.marketRow;
  if (input.marketStall !== undefined) columns.marketStall = input.marketStall;
  if (input.marketLandmark !== undefined) columns.marketLandmark = input.marketLandmark;
  return columns;
}

// The saved market fields of a point as the Seller's cabinet reads them; null when none is set.
export function locationMarketFromColumns(row: Required<LocationMarketColumns>): LocationMarketView | null {
  const view: LocationMarketView = {
    marketId: row.marketId,
    customName: row.marketCustomName,
    pavilion: row.marketPavilion,
    row: row.marketRow,
    stall: row.marketStall,
    landmark: row.marketLandmark,
  };
  return Object.values(view).every((value) => value === null) ? null : view;
}
