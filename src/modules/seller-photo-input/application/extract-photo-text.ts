import { z } from 'zod';
import {
  PHOTO_FAKE_NO_TEXT_MARKER,
  PHOTO_FAKE_TRANSCRIPT,
  PHOTO_FIELD,
  PHOTO_LANGUAGES,
  PHOTO_MIME,
  PhotoInputError,
  validatePhotoSet,
  type CheckedPhoto,
  type PhotoInputEnvironment,
} from '../contracts/seller-photo-input.contract';
import { readPhotoOcrConfig, readSellerPhotoInputMode, type PhotoOcrConfig } from './photo-config';

// seller-photo-input §3.4–§3.6. Photos and text are held only for the time of this call: nothing is stored or logged.

// Contract §3.6: exactly `{ text }`; any other field means a different service answered.
const ocrResponseSchema = z.object({ text: z.string().max(20_000) }).strict();

// One process-wide counter of recognitions in flight; a full house is refused at once (429), never queued.
let active = 0;

function fakeDelayMs(env: PhotoInputEnvironment): number {
  // Test-only pause of the `fake` adapter so the processing screen can be observed; never read in `real` mode.
  const raw = env.SELLER_PHOTO_FAKE_DELAY_MS;
  if (!raw || !/^\d+$/.test(raw)) return 0;
  return Math.min(Number(raw), 10_000);
}

const marker = new TextEncoder().encode(PHOTO_FAKE_NO_TEXT_MARKER);

function carriesMarker(bytes: Uint8Array): boolean {
  outer: for (let offset = 0; offset + marker.length <= bytes.byteLength; offset += 1) {
    for (let index = 0; index < marker.length; index += 1) if (bytes[offset + index] !== marker[index]) continue outer;
    return true;
  }
  return false;
}

async function fakeText(photos: CheckedPhoto[], env: PhotoInputEnvironment): Promise<string> {
  const delay = fakeDelayMs(env);
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  return photos.some(({ bytes }) => carriesMarker(bytes)) ? '' : PHOTO_FAKE_TRANSCRIPT;
}

function isAbort(error: unknown) {
  const name = error instanceof Error ? error.name : '';
  return name === 'TimeoutError' || name === 'AbortError';
}

async function realText(photos: CheckedPhoto[], config: PhotoOcrConfig): Promise<string> {
  const url = new URL(config.url!);
  url.searchParams.set('languages', PHOTO_LANGUAGES);
  const form = new FormData();
  photos.forEach(({ bytes, format }, index) => {
    form.append(PHOTO_FIELD, new Blob([new Uint8Array(bytes)], { type: PHOTO_MIME[format] }), `photo-${index + 1}.${format}`);
  });
  const headers: Record<string, string> = { accept: 'application/json' };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: 'no-store',
      // The photos and the key go only to the configured service: a redirect is a failure, never followed.
      redirect: 'error',
    });
  } catch (error) {
    if (isAbort(error)) throw new PhotoInputError('PHOTO_INPUT_TIMEOUT');
    console.error('Seller photo recognition request failed');
    throw new PhotoInputError('PHOTO_INPUT_FAILED');
  }
  if (response.redirected || (response.status >= 300 && response.status < 400)) {
    console.error('Seller photo recognition answered with a redirect');
    throw new PhotoInputError('PHOTO_INPUT_FAILED');
  }
  if (response.status === 429) throw new PhotoInputError('PHOTO_INPUT_BUSY');
  if (!response.ok) {
    console.error(`Seller photo recognition answered ${response.status}`);
    throw new PhotoInputError('PHOTO_INPUT_FAILED');
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (isAbort(error)) throw new PhotoInputError('PHOTO_INPUT_TIMEOUT');
    body = null;
  }
  const parsed = ocrResponseSchema.safeParse(body);
  if (!parsed.success) {
    console.error('Seller photo recognition answer does not match { text }');
    throw new PhotoInputError('PHOTO_INPUT_FAILED');
  }
  return parsed.data.text;
}

export async function extractSellerPhotoText(
  photos: readonly Uint8Array[],
  dependencies: { env?: PhotoInputEnvironment } = {},
): Promise<{ text: string }> {
  const env = dependencies.env ?? process.env;
  const mode = readSellerPhotoInputMode(env);
  if (mode === 'off') throw new PhotoInputError('PHOTO_INPUT_UNAVAILABLE');
  const config = readPhotoOcrConfig(env, mode === 'real');
  if ('invalid' in config) throw new PhotoInputError('PHOTO_INPUT_UNAVAILABLE');
  const checked = validatePhotoSet(photos);
  if (active >= config.concurrency) throw new PhotoInputError('PHOTO_INPUT_BUSY');
  active += 1;
  try {
    const raw = mode === 'fake' ? await fakeText(checked, env) : await realText(checked, config);
    const text = raw.trim();
    if (!text) throw new PhotoInputError('PHOTO_INPUT_NO_TEXT');
    return { text };
  } finally {
    active -= 1;
  }
}
