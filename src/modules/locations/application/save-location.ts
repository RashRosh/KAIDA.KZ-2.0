import type { Database } from '../../../db/client';
import { findActiveAddressDirectoryEntry } from '../../address-directory/infrastructure/address-directory.repository';
import { AddressDirectoryEntryNotFoundError } from '../../address-directory/application/address-directory-errors';
import type { LocationSaveInput, LocationView } from '../contracts/location.contract';
import { savePointDetailsInTransaction } from '../details/point-details.application';
import { pointDetailsInputSchema, type PointDetailsView } from '../details/point-details.contract';
import { findLatestPointDetails } from '../details/point-details.repository';
import { createLocation, ownedLocationExists, type LocationDb } from '../infrastructure/locations.repository';
import { marketColumnsFor } from '../market/market-location';
import { assertActiveMarket } from '../market/markets.repository';
import { createLocationRetryGuard } from './location-retry';

export type SavedLocation = LocationView & { details?: PointDetailsView };
type Seller = { id: string; displayName: string };
type Created = { seller: Seller; location: SavedLocation };

export async function resolveLocationFields(tx: LocationDb, input: LocationSaveInput) {
  const selected = input.addressDirectoryEntryId
    ? await findActiveAddressDirectoryEntry(tx, input.addressDirectoryEntryId) : null;
  if (input.addressDirectoryEntryId && !selected) throw new AddressDirectoryEntryNotFoundError();
  const market = marketColumnsFor(input);
  await assertActiveMarket(tx, market.marketId);
  // Directory text is canonical. Explicit geo (including null) overrides its pin.
  // With neither field, edits leave geo untouched and new points have no pin.
  const geo = input.geo !== undefined || !selected ? input.geo
    : { latitude: selected.latitude, longitude: selected.longitude };
  return { addressText: selected?.addressText ?? input.addressText, geo, market };
}

export async function withSavedDetails(
  tx: LocationDb, sellerId: string, location: LocationView, details: LocationSaveInput['details'],
): Promise<SavedLocation> {
  if (details === undefined) return location;
  const saved = await savePointDetailsInTransaction(tx, sellerId, location.id, pointDetailsInputSchema.parse(details));
  return { ...location, details: saved };
}

// Both create endpoints share an idempotency key, including when bundled as separate routes.
const state = globalThis as typeof globalThis & { kaidaLocationRetries?: ReturnType<typeof createLocationRetryGuard<Created>> };
const retry = state.kaidaLocationRetries ??= createLocationRetryGuard<Created>();

export function createPointForOwner(
  database: Database, ownerUserId: string, input: LocationSaveInput,
  getSeller: (tx: LocationDb) => Promise<Seller>, copyLatest: boolean,
) {
  return retry(ownerUserId, input.clientRequestId, () => database.transaction(async (tx) => {
    const seller = await getSeller(tx);
    const fields = await resolveLocationFields(tx, input);
    const latest = copyLatest && input.details === undefined ? await findLatestPointDetails(tx, seller.id) : null;
    const location = await createLocation(tx, {
      sellerId: seller.id, name: input.name, type: input.type, ...fields,
      ...(latest ? {
        details: {
          phoneE164: latest.phoneE164,
          whatsappPhoneE164: latest.whatsappPhoneE164,
          openingHours: latest.openingHours,
          openingHoursNeedsReview: latest.openingHoursNeedsReview,
        },
      } : {}),
    });
    return { seller, location: await withSavedDetails(tx, seller.id, location, input.details) };
  }), (saved) => ownedLocationExists(database, ownerUserId, saved.location.id));
}
