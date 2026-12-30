import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { sellers } from '../../sellers/db/sellers.table';
import { locations } from '../db/locations.table';
import { unsetOpeningHours, type OpeningHours } from '../hours/opening-hours';
import type { LocationGeo, LocationIdentityInput, LocationType, LocationView } from '../contracts/location.contract';
import { locationMarketFromColumns, marketColumnsFor, type LocationMarketColumns } from '../market/market-location';

export type LocationDb = Pick<Database, 'insert' | 'select' | 'update'>;

type LocationRow = {
  id: string;
  name: string;
  addressText: string;
  type: string;
  latitude: number | null;
  longitude: number | null;
} & Required<LocationMarketColumns>;

const locationSelection = {
  id: locations.id,
  name: locations.name,
  addressText: locations.addressText,
  type: locations.type,
  latitude: locations.latitude,
  longitude: locations.longitude,
  marketId: locations.marketId,
  marketCustomName: locations.marketCustomName,
  marketPavilion: locations.marketPavilion,
  marketRow: locations.marketRow,
  marketStall: locations.marketStall,
  marketLandmark: locations.marketLandmark,
};

function toLocationView(row: LocationRow): LocationView {
  if ((row.latitude === null) !== (row.longitude === null)) {
    throw new Error('Location geo invariant violated');
  }

  const geo: LocationGeo | null = row.latitude === null
    ? null
    : { latitude: row.latitude, longitude: row.longitude as number };

  // B-MARKET-TEXT: the market fields are part of the view only when the point has any of them.
  const market = locationMarketFromColumns(row);
  return {
    id: row.id,
    name: row.name,
    addressText: row.addressText,
    type: row.type as LocationType,
    geo,
    ...(market ? { market } : {}),
  };
}

export async function createLocation(
  database: LocationDb,
  values: {
    sellerId: string;
    name: string;
    addressText: string;
    type: LocationType;
    geo?: LocationGeo | null;
    // B-MARKET-TEXT: the point's market columns (marketColumnsFor), already checked against the directory
    market?: LocationMarketColumns;
    // Omitted: no contacts and hours «не указано» for every day (seller-ai-text-real-parser §18: nothing invented).
    details?: { phoneE164: string | null; whatsappPhoneE164: string | null; openingHours: OpeningHours; openingHoursNeedsReview: boolean };
  },
): Promise<LocationView> {
  const rows = await database
    .insert(locations)
    .values({
      sellerId: values.sellerId,
      name: values.name,
      addressText: values.addressText,
      type: values.type,
      latitude: values.geo?.latitude,
      longitude: values.geo?.longitude,
      ...(values.market ?? {}),
      ...(values.details ?? { openingHours: unsetOpeningHours(), openingHoursNeedsReview: false }),
    })
    .returning(locationSelection);
  const location = rows[0];
  if (!location) throw new Error('Location insert did not return a row');
  return toLocationView(location);
}

export async function ownedLocationExists(database: LocationDb, ownerUserId: string, locationId: string) {
  const [row] = await database.select({ id: locations.id }).from(locations)
    .innerJoin(sellers, eq(sellers.id, locations.sellerId))
    .where(and(eq(locations.id, locationId), eq(sellers.ownerUserId, ownerUserId))).limit(1);
  return Boolean(row);
}

export async function listLocationsBySeller(database: LocationDb, sellerId: string): Promise<LocationView[]> {
  const rows = await database
    .select(locationSelection)
    .from(locations)
    .where(eq(locations.sellerId, sellerId))
    // Oldest first, so the last entry is the latest point — the same order the contact default uses (§18).
    .orderBy(asc(locations.createdAt), asc(locations.id));
  return rows.map(toLocationView);
}

export async function updateLocationGeo(
  database: LocationDb,
  values: { sellerId: string; locationId: string; latitude: number; longitude: number },
): Promise<LocationView | null> {
  const rows = await database
    .update(locations)
    .set({ latitude: values.latitude, longitude: values.longitude })
    .where(and(eq(locations.id, values.locationId), eq(locations.sellerId, values.sellerId)))
    .returning(locationSelection);

  return rows[0] ? toLocationView(rows[0]) : null;
}

export async function updateLocationIdentity(
  database: LocationDb,
  values: { sellerId: string; locationId: string; identity: LocationIdentityInput; selectedGeo?: LocationGeo | null },
): Promise<LocationView | null> {
  const rows = await database
    .update(locations)
    .set({
      name: values.identity.name,
      type: values.identity.type,
      addressText: values.identity.addressText,
      ...marketColumnsFor(values.identity),
      ...(values.selectedGeo === undefined ? {} : {
        latitude: values.selectedGeo?.latitude ?? null,
        longitude: values.selectedGeo?.longitude ?? null,
      }),
    })
    .where(and(eq(locations.id, values.locationId), eq(locations.sellerId, values.sellerId)))
    .returning(locationSelection);

  return rows[0] ? toLocationView(rows[0]) : null;
}
