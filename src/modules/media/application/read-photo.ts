import { getDatabase, type Database } from '../../../db/client';
import type { PhotoVariant } from '../contracts/photo.contract';
import { findPhotoAccess } from '../infrastructure/photos.repository';
import { getPhotoStorage, type PhotoStorage } from '../storage/photo-storage';

export type PhotoReadResult =
  | { status: 'ok'; data: Buffer; visibility: 'public' | 'owner' }
  | { status: 'not_found' };

// A photo is public while it is attached to an active non-test Offer of a card not removed by an operator; otherwise
// only its owner may fetch it, and an operator any photo of a published non-test card (operator-post-check).
// Test photos are NEVER public and are served ONLY as private ('owner') to verified admins with active TEST MODE;
// everyone else (including admins with TEST MODE off) receives not_found.
export async function readPhoto(
  photoId: string,
  variant: PhotoVariant,
  viewerUserId: string | null,
  dependencies: { database?: Database; storage?: PhotoStorage; viewerIsOperator?: boolean; viewerTestModeActive?: boolean } = {},
): Promise<PhotoReadResult> {
  const database = dependencies.database ?? getDatabase();
  const storage = dependencies.storage ?? getPhotoStorage();
  const access = await findPhotoAccess(database, photoId);
  if (!access) return { status: 'not_found' };

  if (access.isTestPhoto) {
    if (!dependencies.viewerIsOperator || !dependencies.viewerTestModeActive) {
      return { status: 'not_found' };
    }
    const data = await storage.read(photoId, variant);
    return data ? { status: 'ok', data, visibility: 'owner' } : { status: 'not_found' };
  }

  const visibility = access.publicViaActiveOffer ? 'public'
    : access.ownerUserId === viewerUserId || (dependencies.viewerIsOperator && access.attachedToOffer) ? 'owner'
      : null;
  if (!visibility) return { status: 'not_found' };
  const data = await storage.read(photoId, variant);
  return data ? { status: 'ok', data, visibility } : { status: 'not_found' };
}
