import { getDatabase, type Database } from '../../../db/client';
import { releaseUnattachedPhotos } from '../infrastructure/photos.repository';

export async function releaseUnattachedPhoto(
  ownerUserId: string,
  photoId: string,
  dependencies: { database?: Database; now?: Date } = {},
): Promise<boolean> {
  const database = dependencies.database ?? getDatabase();
  const released = await releaseUnattachedPhotos(database, ownerUserId, [photoId], dependencies.now ?? new Date());
  return released.length > 0;
}
