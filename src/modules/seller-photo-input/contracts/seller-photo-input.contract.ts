// seller-photo-input (S19, P2-10): the photo formats, their limits and the error codes of
// `POST /api/seller/photo-input/extractions`. Recognition creates only text; drafts come from the existing text input.
// The photos are private input: they are never stored and never become buyer offer photos (CJM P2-10.2).

export const sellerPhotoInputModes = ['off', 'fake', 'real'] as const;
export type SellerPhotoInputMode = typeof sellerPhotoInputModes[number];

export type PhotoInputEnvironment = Readonly<Record<string, string | undefined>>;

// D-1 = A: one to three photos per pass; each at most 2 MB, the whole request at most 6.5 MB.
export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 2_000_000;
export const MAX_TOTAL_BYTES = 6_500_000;
// The multipart field that carries the photos.
export const PHOTO_FIELD = 'photos';
// D-2 = A: price lists and tags in Russian and Kazakh.
export const PHOTO_LANGUAGES = 'ru,kk';
// The browser prepares photos to at most this many pixels on the longer side.
export const PHOTO_MAX_SIDE = 1600;

export const photoFormats = ['jpeg', 'png', 'webp'] as const;
export type PhotoFormat = typeof photoFormats[number];
export const PHOTO_MIME: Record<PhotoFormat, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// `fake` recognition: a deterministic RU + KK price list for CI and the local stand; the existing text input turns it
// into drafts. A photo whose bytes carry PHOTO_FAKE_NO_TEXT_MARKER reads as a photo without text (`fake` only).
export const PHOTO_FAKE_TRANSCRIPT = 'Помидоры 900 за кг\nҚияр 600 за кг\nНан 250 шт\nСүт 450 за упаковку 1 л';
export const PHOTO_FAKE_NO_TEXT_MARKER = 'KAIDA-FAKE-NO-TEXT';

export const photoInputErrorStatus = {
  PHOTO_INPUT_UNAVAILABLE: 503,
  PHOTO_INPUT_TOO_MANY_PHOTOS: 400,
  PHOTO_INPUT_EMPTY: 400,
  PHOTO_INPUT_TOO_LARGE: 413,
  PHOTO_INPUT_BAD_IMAGE: 400,
  PHOTO_INPUT_NO_TEXT: 422,
  PHOTO_INPUT_BUSY: 429,
  PHOTO_INPUT_TIMEOUT: 503,
  PHOTO_INPUT_FAILED: 503,
} as const;

export type PhotoInputErrorCode = keyof typeof photoInputErrorStatus;

const messages: Record<PhotoInputErrorCode, string> = {
  PHOTO_INPUT_UNAVAILABLE: 'Ввод с фото сейчас недоступен.',
  PHOTO_INPUT_TOO_MANY_PHOTOS: 'Можно отправить не больше 3 фото.',
  PHOTO_INPUT_EMPTY: 'Выберите хотя бы одно фото.',
  PHOTO_INPUT_TOO_LARGE: 'Фото слишком большое.',
  PHOTO_INPUT_BAD_IMAGE: 'Файл не похож на фото JPEG, PNG или WebP.',
  PHOTO_INPUT_NO_TEXT: 'Текст на фото не распознан.',
  PHOTO_INPUT_BUSY: 'Сервис распознавания занят.',
  PHOTO_INPUT_TIMEOUT: 'Сервис распознавания не ответил вовремя.',
  PHOTO_INPUT_FAILED: 'Не удалось распознать фото.',
};

export class PhotoInputError extends Error {
  readonly status: number;
  constructor(readonly code: PhotoInputErrorCode) {
    super(messages[code]);
    this.name = 'PhotoInputError';
    this.status = photoInputErrorStatus[code];
  }
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPng(bytes: Uint8Array): boolean {
  // Signature, a first IHDR chunk with a non-zero size, and the IEND chunk at the very end (not truncated).
  if (bytes.byteLength < 8 + 25 + 12 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return false;
  if (ascii(bytes, 12, 4) !== 'IHDR') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(16) === 0 || view.getUint32(20) === 0) return false;
  return ascii(bytes, bytes.byteLength - 8, 4) === 'IEND';
}

function isJpeg(bytes: Uint8Array): boolean {
  // SOI + a marker, and the EOI marker near the end (cameras may append a few padding bytes after it).
  if (bytes.byteLength < 8 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return false;
  const tail = Math.max(3, bytes.byteLength - 64);
  for (let offset = bytes.byteLength - 2; offset >= tail; offset -= 1) {
    if (bytes[offset] === 0xff && bytes[offset + 1] === 0xd9) return true;
  }
  return false;
}

function isWebp(bytes: Uint8Array): boolean {
  // RIFF....WEBP with outer RIFF size and first VP8 / VP8L / VP8X chunk payload fitting inside the bytes.
  if (bytes.byteLength < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  if (riffSize < 12 || riffSize + 8 > bytes.byteLength) return false;
  const chunk = ascii(bytes, 12, 4);
  if (chunk !== 'VP8 ' && chunk !== 'VP8L' && chunk !== 'VP8X') return false;
  const chunkSize = view.getUint32(16, true);
  return chunkSize > 0 && 12 + chunkSize <= riffSize && 20 + chunkSize <= bytes.byteLength;
}

// The real format by its bytes: a declared MIME type or file name is never trusted.
export function detectPhotoFormat(bytes: Uint8Array): PhotoFormat | null {
  if (isJpeg(bytes)) return 'jpeg';
  if (isPng(bytes)) return 'png';
  if (isWebp(bytes)) return 'webp';
  return null;
}

export type CheckedPhoto = { bytes: Uint8Array; format: PhotoFormat };

// Server checks before any recognition call (contract §3.5): count, size of each photo, then the format by its bytes.
export function validatePhotoSet(photos: readonly Uint8Array[]): CheckedPhoto[] {
  if (photos.length === 0) throw new PhotoInputError('PHOTO_INPUT_EMPTY');
  if (photos.length > MAX_PHOTOS) throw new PhotoInputError('PHOTO_INPUT_TOO_MANY_PHOTOS');
  if (photos.some((bytes) => bytes.byteLength > MAX_PHOTO_BYTES)) throw new PhotoInputError('PHOTO_INPUT_TOO_LARGE');
  return photos.map((bytes) => {
    const format = detectPhotoFormat(bytes);
    if (!format) throw new PhotoInputError('PHOTO_INPUT_BAD_IMAGE');
    return { bytes, format };
  });
}
