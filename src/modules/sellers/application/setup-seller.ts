import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { createLocation } from '../../locations/infrastructure/locations.repository';
import type { SellerSetupInput, SellerView } from '../contracts/seller.contract';
import { createSeller, findSellerByOwner } from '../infrastructure/sellers.repository';
import { findActiveAddressDirectoryEntry } from '../../address-directory/infrastructure/address-directory.repository';
import { AddressDirectoryEntryNotFoundError } from '../../address-directory/application/address-directory-errors';
import { marketColumnsFor } from '../../locations/market/market-location';
import { assertActiveMarket } from '../../locations/market/markets.repository';

export class SellerAlreadyExistsError extends Error {
  readonly code = 'SELLER_ALREADY_EXISTS' as const;

  constructor() {
    super('У этого пользователя уже есть продавец.');
    this.name = 'SellerAlreadyExistsError';
  }
}

function hasOwnedSellerUniqueViolationFields(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; constraint?: unknown };
  return candidate.code === '23505' && candidate.constraint === 'sellers_owner_user_id_owned_unique';
}

function isOwnedSellerUniqueViolation(error: unknown): boolean {
  if (hasOwnedSellerUniqueViolationFields(error)) return true;
  if (!error || typeof error !== 'object') return false;
  return hasOwnedSellerUniqueViolationFields((error as { cause?: unknown }).cause);
}

export async function setupSeller(
  ownerUserId: string,
  input: SellerSetupInput,
  dependencies: { database?: Database } = {},
): Promise<SellerView> {
  const database = dependencies.database ?? getDatabase();
  try {
    return await database.transaction(async (tx) => {
      const existing = await findSellerByOwner(tx, ownerUserId);
      if (existing) throw new SellerAlreadyExistsError();
      const selected = input.location.addressDirectoryEntryId
        ? await findActiveAddressDirectoryEntry(tx, input.location.addressDirectoryEntryId)
        : null;
      if (input.location.addressDirectoryEntryId && !selected) throw new AddressDirectoryEntryNotFoundError();
      const market = marketColumnsFor(input.location);
      await assertActiveMarket(tx, market.marketId);

      const seller = await createSeller(tx, {
        ownerUserId,
        displayName: input.seller.displayName.trim(),
      });
      const location = await createLocation(tx, {
        sellerId: seller.id,
        name: input.location.name.trim(),
        addressText: selected?.addressText ?? input.location.addressText.trim(),
        type: input.location.type,
        ...(selected ? { geo: { latitude: selected.latitude, longitude: selected.longitude } } : {}),
        market,
      });
      return { ...seller, locations: [location] };
    });
  } catch (error) {
    if (error instanceof SellerAlreadyExistsError) throw error;
    if (isOwnedSellerUniqueViolation(error)) throw new SellerAlreadyExistsError();
    throw error;
  }
}
