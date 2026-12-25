import { randomUUID } from 'node:crypto';
import { getDatabase, type Database } from '../../../db/client';
import { PHOTO_MAX_UNATTACHED_PER_OWNER, PHOTO_MAX_UPLOADS_PER_OWNER_24H } from '../config/photo-limits';
import { PhotoRejectedError, type UploadedPhotoView } from '../contracts/photo.contract';
import { countRecentUploads, countUnattachedPhotos, insertPhoto } from '../infrastructure/photos.repository';
import { processPhoto } from '../processing/process-photo';
import { getPhotoStorage, type PhotoStorage } from '../storage/photo-storage';

export async function uploadPhoto(
  ownerUserId: string,
  input: Buffer,
  dependencies: { database?: Database; storage?: PhotoStorage; now?: Date } = {},
): Promise<UploadedPhotoView> {
  const database = dependencies.database ?? getDatabase();
  const storage = dependencies.storage ?? getPhotoStorage();
  const now = dependencies.now ?? new Date();

  const [unattached, recentUploads] = await Promise.all([
    countUnattachedPhotos(database, ownerUserId, now),
    countRecentUploads(database, ownerUserId, now),
  ]);
  if (unattached >= PHOTO_MAX_UNATTACHED_PER_OWNER || recentUploads >= PHOTO_MAX_UPLOADS_PER_OWNER_24H) {
    throw new PhotoRejectedError('PHOTO_UNATTACHED_LIMIT');
  }
  const processed = await processPhoto(input);
  const id = randomUUID();
  // Files first: a row never points at missing files; a failed insert only leaves unreachable files behind.
  await storage.write(id, 'display', processed.display);
  await storage.write(id, 'thumb', processed.thumb);
  await insertPhoto(database, { id, ownerUserId, width: processed.width, height: processed.height });
  return { id, width: processed.width, height: processed.height };
}
