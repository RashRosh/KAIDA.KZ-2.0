import { NextRequest, NextResponse } from 'next/server';
import { getOwnedSeller } from '@/modules/sellers/application/get-owned-seller';
import { isSellerPhotoInputEnabledFor } from '@/modules/seller-photo-input/application/photo-config';
import { extractSellerPhotoText } from '@/modules/seller-photo-input/application/extract-photo-text';
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  MAX_TOTAL_BYTES,
  PHOTO_FIELD,
  PhotoInputError,
} from '@/modules/seller-photo-input/contracts/seller-photo-input.contract';
import { jsonError, noStore, sellerUser } from '../../cards/_shared';

export const runtime = 'nodejs';
// Longer than the largest recognition timeout (180 s).
export const maxDuration = 200;

function photoError(error: PhotoInputError) {
  return jsonError(error.code, error.message, error.status);
}

// Reads at most MAX_TOTAL_BYTES + 1 bytes: a larger body is refused without being held in memory whole.
async function readLimitedBody(request: NextRequest): Promise<Uint8Array | 'tooLarge'> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_TOTAL_BYTES) return 'tooLarge';
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_TOTAL_BYTES) {
      await reader.cancel().catch(() => undefined);
      return 'tooLarge';
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

// The `photos` files of a multipart body, in order. Anything that is not multipart with files there is a bad image.
async function readPhotos(body: Uint8Array, contentType: string): Promise<Uint8Array[]> {
  if (!/^multipart\/form-data\s*;/i.test(contentType)) throw new PhotoInputError('PHOTO_INPUT_BAD_IMAGE');
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
  } catch {
    throw new PhotoInputError('PHOTO_INPUT_BAD_IMAGE');
  }
  const entries = form.getAll(PHOTO_FIELD);
  if (entries.length === 0) throw new PhotoInputError('PHOTO_INPUT_EMPTY');
  if (entries.length > MAX_PHOTOS) throw new PhotoInputError('PHOTO_INPUT_TOO_MANY_PHOTOS');
  if (entries.some((entry) => typeof entry === 'string')) throw new PhotoInputError('PHOTO_INPUT_BAD_IMAGE');
  const files = entries as File[];
  if (files.some((file) => file.size > MAX_PHOTO_BYTES)) throw new PhotoInputError('PHOTO_INPUT_TOO_LARGE');
  return Promise.all(files.map(async (file) => new Uint8Array(await file.arrayBuffer())));
}

// seller-photo-input §3.5: session → photo access → seller → size → count, each size, format by bytes → free slot →
// recognition → `{ text }`. Nothing is written to the database, files or logs; photos and text live only for this request.
export async function POST(request: NextRequest): Promise<Response> {
  const user = await sellerUser(request);
  if (user instanceof Response) return user;
  if (!isSellerPhotoInputEnabledFor(user)) return photoError(new PhotoInputError('PHOTO_INPUT_UNAVAILABLE'));

  try {
    if (!await getOwnedSeller(user.id)) return jsonError('SELLER_REQUIRED', 'Сначала создайте торговую точку.', 409);
  } catch {
    console.error('Seller photo input seller lookup failed');
    return photoError(new PhotoInputError('PHOTO_INPUT_FAILED'));
  }

  let body: Uint8Array | 'tooLarge';
  try {
    body = await readLimitedBody(request);
  } catch {
    return photoError(new PhotoInputError('PHOTO_INPUT_BAD_IMAGE'));
  }
  if (body === 'tooLarge') return photoError(new PhotoInputError('PHOTO_INPUT_TOO_LARGE'));

  try {
    const photos = await readPhotos(body, request.headers.get('content-type') ?? '');
    const result = await extractSellerPhotoText(photos);
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    if (error instanceof PhotoInputError) return photoError(error);
    console.error('Seller photo recognition failed');
    return photoError(new PhotoInputError('PHOTO_INPUT_FAILED'));
  }
}
