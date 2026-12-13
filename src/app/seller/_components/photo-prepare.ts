import {
  MAX_PHOTO_BYTES,
  PHOTO_MAX_SIDE,
} from '../../../modules/seller-photo-input/contracts/seller-photo-input.contract';

// seller-photo-input §3.2: a phone photo is made smaller in the browser before it is sent — at most 1600 px on the
// longer side, JPEG at most 2 MB. A small JPEG / PNG / WebP is sent as it is. Everything stays in tab memory.
// What the seller sees is never the picked file itself: the thumbnail and the photo for «Посмотреть фото» are new
// JPEGs drawn from the decoded pixels, so only plain raster images reach the page.

const KEPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** `blob` is what is uploaded; `previewBlob` (at most 480 px) and `viewBlob` are redrawn copies for the screen. */
export type PreparedPhoto = { blob: Blob; previewBlob: Blob; viewBlob: Blob; width: number; height: number };

export const PREVIEW_MAX_SIDE = 480;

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

function draw(bitmap: ImageBitmap, max: number): HTMLCanvasElement {
  const size = fitWithin(bitmap.width, bitmap.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new PhotoPrepareError('badFile');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  return canvas;
}

async function redrawn(bitmap: ImageBitmap, max: number): Promise<Blob> {
  const blob = await toJpeg(draw(bitmap, max), 0.85);
  if (!blob) throw new PhotoPrepareError('badFile');
  return blob;
}

/** Builds a `blob:` URL only for a redrawn image of this page; anything else is not shown. */
export function safeBlobUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'blob:') return undefined;
    if (typeof window !== 'undefined' && parsed.origin !== window.location.origin) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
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
    const previewBlob = await redrawn(bitmap, PREVIEW_MAX_SIDE);
    // A small valid original is uploaded byte for byte; the screen still gets a redrawn copy of it.
    if (keepsOriginal(original)) {
      return { blob: file, previewBlob, viewBlob: await redrawn(bitmap, PHOTO_MAX_SIDE), width: bitmap.width, height: bitmap.height };
    }
    const canvas = draw(bitmap, PHOTO_MAX_SIDE);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await toJpeg(canvas, quality);
      if (blob && blob.size <= MAX_PHOTO_BYTES) return { blob, previewBlob, viewBlob: blob, width: canvas.width, height: canvas.height };
    }
    throw new PhotoPrepareError('tooLarge');
  } finally {
    bitmap.close();
  }
}
