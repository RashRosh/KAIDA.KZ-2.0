import { getDatabase, type Database } from '../../../db/client';
import { findSellerByOwner } from '../../sellers/infrastructure/sellers.repository';
import type { LocationSaveInput } from '../contracts/location.contract';
import { SellerRequiredError } from './location-errors';
import { createPointForOwner, type SavedLocation } from './save-location';

export async function createOwnedLocation(
  ownerUserId: string,
  input: LocationSaveInput,
  dependencies: { database?: Database } = {},
): Promise<SavedLocation> {
  const database = dependencies.database ?? getDatabase();
  const { location } = await createPointForOwner(database, ownerUserId, input, async (tx) => {
    const seller = await findSellerByOwner(tx, ownerUserId);
    if (!seller) throw new SellerRequiredError();
    return seller;
  }, true);
  return location;
}
