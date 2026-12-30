import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { createPointForOwner } from '../../locations/application/save-location';
import { locationSaveSchema } from '../../locations/contracts/location.contract';
import type { PointDetailsView } from '../../locations/details/point-details.contract';
import { sellerSetupBodySchema, type SellerView } from '../contracts/seller.contract';
import { z } from 'zod';
import { createSeller, findSellerByOwner } from '../infrastructure/sellers.repository';

export const setupSaveSchema = sellerSetupBodySchema.extend({
  location: locationSaveSchema,
  clientRequestId: z.uuid().optional(),
}).refine(({ clientRequestId, location }) =>
  !clientRequestId || !location.clientRequestId || clientRequestId === location.clientRequestId,
);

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
  input: z.infer<typeof setupSaveSchema>,
  dependencies: { database?: Database } = {},
): Promise<SellerView & { details?: PointDetailsView }> {
  const database = dependencies.database ?? getDatabase();
  try {
    const first = {
      ...input.location,
      name: input.location.name.trim(),
      addressText: input.location.addressText.trim(),
      clientRequestId: input.clientRequestId ?? input.location.clientRequestId,
    };
    const { seller, location: saved } = await createPointForOwner(database, ownerUserId, first, async (tx) => {
      const existing = await findSellerByOwner(tx, ownerUserId);
      if (existing) throw new SellerAlreadyExistsError();
      return createSeller(tx, { ownerUserId, displayName: input.seller.displayName.trim() });
    }, false);
    const { details, ...location } = saved;
    return { ...seller, locations: [location], ...(details ? { details } : {}) };
  } catch (error) {
    if (error instanceof SellerAlreadyExistsError) throw error;
    if (isOwnedSellerUniqueViolation(error)) throw new SellerAlreadyExistsError();
    throw error;
  }
}
