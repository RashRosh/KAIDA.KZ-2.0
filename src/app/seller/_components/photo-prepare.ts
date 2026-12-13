import {
  MAX_PHOTO_BYTES,
  PHOTO_MAX_SIDE,
} from '../../../modules/seller-photo-input/contracts/seller-photo-input.contract';

// seller-photo-input §3.2: a phone photo is made smaller in the browser before it is sent — at most 1600 px on the
// longer side, JPEG at most 2 MB. A small JPEG / PNG / WebP is sent as it is. Everything stays in tab memory.

const KEPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type PreparedPhoto = { blob: Blob; width: number; height: number };

export class PhotoPrepareError extends Error {
  constructor(readonly kind: 'badFile' | 'tooLarge') {
    super(kind);
    this.name = 'PhotoPrepareError';
  }
}

export function fitWithin(width: number, height: number, max = PHOTO_MAX_SIDE): { width: number; height: number } {
  const longer = Math.max(width, height);
  if (longer <= max) return { width, height };
  const scale = max / longer;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function keepsOriginal(photo: { type: string; size: number; width: number; height: number }): boolean {
  return KEPT_TYPES.has(photo.type) && photo.size <= MAX_PHOTO_BYTES && Math.max(photo.width, photo.height) <= PHOTO_MAX_SIDE;
}

async function headLooksLikeImage(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  const riff = String.fromCharCode(...head.slice(0, 4)) === 'RIFF' && String.fromCharCode(...head.slice(8, 12)) === 'WEBP';
  // Other camera formats (HEIC) are accepted only if the browser can decode and re-encode them below.
  return jpeg || png || riff || !KEPT_TYPES.has(file.type);
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  if (!await headLooksLikeImage(file)) throw new PhotoPrepareError('badFile');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoPrepareError('badFile');
  }
  try {
    const original = { type: file.type, size: file.size, width: bitmap.width, height: bitmap.height };
    if (keepsOriginal(original)) return { blob: file, width: bitmap.width, height: bitmap.height };
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new PhotoPrepareError('badFile');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await toJpeg(canvas, quality);
      if (blob && blob.size <= MAX_PHOTO_BYTES) return { blob, ...size };
    }
    throw new PhotoPrepareError('tooLarge');
  } finally {
    bitmap.close();
  }
}
