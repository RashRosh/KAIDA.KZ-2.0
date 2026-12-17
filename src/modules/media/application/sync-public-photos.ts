import { copyFile, mkdir, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from '../../../db/client';
import { photoVariants } from '../contracts/photo.contract';
import { listPublicPhotoIds } from '../infrastructure/photos.repository';

// perf-photos (docs/slices/perf-photos/SLICE_CONTRACT.md §3.2): makes the derived public directory hold exactly both
// variants of every photo that is public now. Its only sources are the database and PHOTO_STORAGE_DIR, which is only read
// here: nothing in it is ever written, renamed or deleted (R2). Only files of the photo layout and this sync's own
// temporary files are touched; anything else in the directory is left alone.

export type PublicPhotoSyncResult = { removed: number; copied: number; missing: number };

const PREFIX_PATTERN = /^[0-9a-f]{2}$/;
const FILE_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(display|thumb)\.webp$/;
const TEMPORARY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(display|thumb)\.webp\.public-\d+\.tmp$/;

function relativeFile(photoId: string, variant: string) {
  return path.join(photoId.slice(0, 2), `${photoId}.${variant}.webp`);
}

async function listDirectory(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function removeIfPresent(file: string) {
  try {
    await unlink(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function syncPublicPhotos(options: {
  database: Pick<Database, 'selectDistinct'>;
  sourceDirectory: string;
  publicDirectory: string;
}): Promise<PublicPhotoSyncResult> {
  const { sourceDirectory, publicDirectory } = options;
  const publicIds = new Set(await listPublicPhotoIds(options.database));
  const result: PublicPhotoSyncResult = { removed: 0, copied: 0, missing: 0 };
  await mkdir(publicDirectory, { recursive: true });

  // 1. Remove first: a photo that stopped being public must stop being served before anything new is copied.
  const present = new Set<string>();
  for (const prefix of await listDirectory(publicDirectory)) {
    if (!prefix.isDirectory() || !PREFIX_PATTERN.test(prefix.name)) continue;
    const prefixDirectory = path.join(publicDirectory, prefix.name);
    for (const entry of await listDirectory(prefixDirectory)) {
      const file = path.join(prefixDirectory, entry.name);
      if (TEMPORARY_PATTERN.test(entry.name)) {
        await removeIfPresent(file);
        continue;
      }
      const match = FILE_PATTERN.exec(entry.name);
      if (!match || match[1]!.slice(0, 2) !== prefix.name) continue;
      // Only a regular file written by this sync is kept; anything else under a photo name (a link) is replaced.
      if (publicIds.has(match[1]!) && entry.isFile()) {
        present.add(entry.name);
      } else {
        await removeIfPresent(file);
        result.removed += 1;
      }
    }
  }

  // 2. Copy what is missing, write-then-rename so the web server never serves a half-written file.
  for (const photoId of publicIds) {
    for (const variant of photoVariants) {
      const relative = relativeFile(photoId, variant);
      if (present.has(path.basename(relative))) continue;
      const target = path.join(publicDirectory, relative);
      const temporary = `${target}.public-${process.pid}.tmp`;
      await mkdir(path.dirname(target), { recursive: true });
      try {
        await copyFile(path.join(sourceDirectory, relative), temporary);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        // The application route answers 404 for such a photo too; nothing to serve.
        console.error(`Public photo sync: source file is missing for photo ${photoId} (${variant})`);
        result.missing += 1;
        continue;
      }
      await rename(temporary, target);
      result.copied += 1;
    }
  }
  return result;
}
