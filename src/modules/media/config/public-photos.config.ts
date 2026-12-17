import path from 'node:path';
import type { PhotoStorageEnvironment } from './photo-storage.config';

// perf-photos: the derived directory of public photo copies served directly by the web server (Caddy).
// Not set (or empty) means the feature is off: photos are served only by the application route, as before.
export function readPublicPhotoDirectory(env: PhotoStorageEnvironment = process.env): string | null {
  const raw = env.PUBLIC_PHOTO_DIR;
  return raw === undefined || raw.trim() === '' ? null : path.resolve(raw);
}

export const PUBLIC_PHOTO_SYNC_CHANNEL = 'kaida_public_photos';
// Signals within this window are folded into one sync run.
export const PUBLIC_PHOTO_SIGNAL_DEBOUNCE_MS = 250;
// Safety net against a lost signal.
export const PUBLIC_PHOTO_SYNC_INTERVAL_MS = 60_000;
// Pause before a lost LISTEN connection is opened again.
export const PUBLIC_PHOTO_RECONNECT_DELAY_MS = 1_000;

// R2: the public copies must never be written into the original photo directory, and the originals must never be
// reachable through the public directory. Equal or nested paths (either way) are refused.
export function publicPhotoDirectoryOverlaps(storageDirectory: string, publicDirectory: string): boolean {
  const storage = path.resolve(storageDirectory);
  const target = path.resolve(publicDirectory);
  const inside = (parent: string, child: string) => {
    const relative = path.relative(parent, child);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  };
  return inside(storage, target) || inside(target, storage);
}
