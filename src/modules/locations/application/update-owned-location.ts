import { getDatabase, type Database } from '../../../db/client';
import { findSellerByOwner } from '../../sellers/infrastructure/sellers.repository';
import type { LocationSaveInput } from '../contracts/location.contract';
import { updateLocationIdentity } from '../infrastructure/locations.repository';
import { LocationNotFoundError } from './location-errors';
import { resolveLocationFields, withSavedDetails, type SavedLocation } from './save-location';

export async function updateOwnedLocation(
  ownerUserId: string,
  locationId: string,
  input: LocationSaveInput,
  dependencies: { database?: Database } = {},
): Promise<SavedLocation> {
  const database = dependencies.database ?? getDatabase();
  return database.transaction(async (tx) => {
    const seller = await findSellerByOwner(tx, ownerUserId);
    if (!seller) throw new LocationNotFoundError();
    const { addressText, geo } = await resolveLocationFields(tx, input);
    const location = await updateLocationIdentity(tx, {
      sellerId: seller.id, locationId, identity: { ...input, addressText }, selectedGeo: geo,
    });
    if (!location) throw new LocationNotFoundError();
    return withSavedDetails(tx, seller.id, location, input.details);
  });
}
