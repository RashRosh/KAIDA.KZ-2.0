import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  availableSellerInputMethods,
  orderSellerInputMethods,
  readLastSellerInputMethod,
} from '../../src/app/seller/_components/input-hub';
import { fitWithin, keepsOriginal, PREVIEW_MAX_SIDE, safeBlobUrl } from '../../src/app/seller/_components/photo-prepare';
import {
  forgetPhotos,
  photosFor,
  photoUrlsFor,
  rememberPhotos,
} from '../../src/app/seller/_components/photo-memory';
import {
  isPhotoInputAvailableForPhone,
  isSellerPhotoInputEnabledFor,
  readPhotoOcrConfig,
  readSellerPhotoInputMode,
} from '../../src/modules/seller-photo-input/application/photo-config';
import { extractSellerPhotoText } from '../../src/modules/seller-photo-input/application/extract-photo-text';
import {
  detectPhotoFormat,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  MAX_TOTAL_BYTES,
  PHOTO_FAKE_NO_TEXT_MARKER,
  PHOTO_FAKE_TRANSCRIPT,
  PhotoInputError,
  validatePhotoSet,
} from '../../src/modules/seller-photo-input/contracts/seller-photo-input.contract';
import { gifBytes, jpegBytes, pdfBytes, pngBytes, svgBytes, webpBytes } from '../support/photo-fixtures';

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof PhotoInputError ? error.code : 'unexpected';
  }
}

async function codeOfAsync(run: Promise<unknown>) {
  try {
    await run;
    return null;
  } catch (error) {
    return error instanceof PhotoInputError ? error.code : String(error);
  }
}

describe('photo checks (contract §3.5)', () => {
  it('limits: 3 photos, 2 MB each, 6.5 MB per request', () => {
    expect([MAX_PHOTOS, MAX_PHOTO_BYTES, MAX_TOTAL_BYTES]).toEqual([3, 2_000_000, 6_500_000]);
  });

  it('recognises JPEG, PNG and WebP by their bytes', () => {
    expect(detectPhotoFormat(jpegBytes())).toBe('jpeg');
    expect(detectPhotoFormat(pngBytes())).toBe('png');
    expect(detectPhotoFormat(webpBytes())).toBe('webp');
  });

  it('rejects SVG, PDF, GIF, text, empty and truncated files whatever their name or type says', () => {
    for (const bytes of [svgBytes, pdfBytes, gifBytes, new TextEncoder().encode('image/png'), new Uint8Array(0)]) {
      expect(detectPhotoFormat(bytes)).toBeNull();
    }
    expect(detectPhotoFormat(pngBytes().slice(0, 40))).toBeNull();
    expect(detectPhotoFormat(jpegBytes().slice(0, 100))).toBeNull();
    expect(detectPhotoFormat(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
    const shortRiff = webpBytes();
    new DataView(shortRiff.buffer).setUint32(4, 10_000, true);
    expect(detectPhotoFormat(shortRiff)).toBeNull();
    const shortChunk = webpBytes();
    new DataView(shortChunk.buffer).setUint32(16, 100, true);
    expect(detectPhotoFormat(shortChunk)).toBeNull();
    const emptyChunk = webpBytes();
    new DataView(emptyChunk.buffer).setUint32(16, 0, true);
    expect(detectPhotoFormat(emptyChunk)).toBeNull();
  });

  it('checks the count, then each size, then each format', () => {
    expect(codeOf(() => validatePhotoSet([]))).toBe('PHOTO_INPUT_EMPTY');
    expect(codeOf(() => validatePhotoSet([pngBytes(), pngBytes(), pngBytes(), pngBytes()]))).toBe('PHOTO_INPUT_TOO_MANY_PHOTOS');
    expect(codeOf(() => validatePhotoSet([pngBytes(), jpegBytes(MAX_PHOTO_BYTES + 1)]))).toBe('PHOTO_INPUT_TOO_LARGE');
    expect(codeOf(() => validatePhotoSet([pngBytes(), svgBytes]))).toBe('PHOTO_INPUT_BAD_IMAGE');
    expect(validatePhotoSet([pngBytes(), jpegBytes(MAX_PHOTO_BYTES), webpBytes()]).map(({ format }) => format)).toEqual(['png', 'jpeg', 'webp']);
  });

  it('maps every error code to its HTTP status', () => {
    const codes = [
      'PHOTO_INPUT_UNAVAILABLE', 'PHOTO_INPUT_TOO_MANY_PHOTOS', 'PHOTO_INPUT_EMPTY', 'PHOTO_INPUT_TOO_LARGE', 'PHOTO_INPUT_BAD_IMAGE',
      'PHOTO_INPUT_NO_TEXT', 'PHOTO_INPUT_BUSY', 'PHOTO_INPUT_TIMEOUT', 'PHOTO_INPUT_FAILED',
    ];
    expect(Object.fromEntries(codes.map((code) => [code, new PhotoInputError(code as never).status]))).toEqual({
      PHOTO_INPUT_UNAVAILABLE: 503, PHOTO_INPUT_TOO_MANY_PHOTOS: 400, PHOTO_INPUT_EMPTY: 400, PHOTO_INPUT_TOO_LARGE: 413,
      PHOTO_INPUT_BAD_IMAGE: 400, PHOTO_INPUT_NO_TEXT: 422, PHOTO_INPUT_BUSY: 429, PHOTO_INPUT_TIMEOUT: 503, PHOTO_INPUT_FAILED: 503,
    });
  });
});

describe('photo configuration (contract §3.6)', () => {
  const user = { id: 'user-1', phoneE164: '+77001112233' };
  const key = 'k'.repeat(32);

  it('is off by default and when the value is unknown', () => {
    expect(readSellerPhotoInputMode({})).toBe('off');
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'on' })).toBe('off');
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'fake' })).toBe('fake');
  });

  it('keeps fake on with leftover settings of a real service: fake never reads its URL or key', () => {
    const leftovers = { SELLER_PHOTO_OCR_URL: 'http://example.com', SELLER_PHOTO_OCR_API_KEY: 'short' };
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'fake', ...leftovers })).toBe('fake');
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'fake', SELLER_PHOTO_OCR_URL: 'not a url' })).toBe('fake');
    expect(readPhotoOcrConfig(leftovers, false)).toEqual({ url: null, apiKey: null, timeoutMs: 60_000, concurrency: 1 });
    // The same leftovers are still rejected for real, and fake still checks its own bounds.
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'real', ...leftovers })).toBe('off');
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'fake', SELLER_PHOTO_OCR_CONCURRENCY: '9' })).toBe('off');
  });

  it('needs text input for the same seller', () => {
    expect(isSellerPhotoInputEnabledFor(user, { SELLER_PHOTO_INPUT: 'fake' })).toBe(false);
    expect(isSellerPhotoInputEnabledFor(user, { SELLER_PHOTO_INPUT: 'fake', SELLER_TEXT_INPUT: 'fake' })).toBe(true);
    expect(isSellerPhotoInputEnabledFor(user, { SELLER_PHOTO_INPUT: 'off', SELLER_TEXT_INPUT: 'fake' })).toBe(false);
    expect(isSellerPhotoInputEnabledFor(null, { SELLER_PHOTO_INPUT: 'fake', SELLER_TEXT_INPUT: 'fake' })).toBe(false);
  });

  it('applies the photo allowlist by user id or login phone, independently of the voice allowlist', () => {
    const env = { SELLER_PHOTO_INPUT: 'fake', SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT_ALLOWLIST: ' +77001112233 , other ', SELLER_VOICE_INPUT_ALLOWLIST: '+77000000009' };
    expect(isSellerPhotoInputEnabledFor(user, env)).toBe(true);
    expect(isSellerPhotoInputEnabledFor({ id: 'other', phoneE164: '+77000000000' }, env)).toBe(true);
    expect(isSellerPhotoInputEnabledFor({ id: 'x', phoneE164: '+77000000009' }, env)).toBe(false);
    expect(isPhotoInputAvailableForPhone('+77001112233', env)).toBe(true);
    expect(isPhotoInputAvailableForPhone('+77000000001', env)).toBe(false);
  });

  it('accepts http only for a loopback service, needs a 32-character key elsewhere and no URL credentials', () => {
    expect(readPhotoOcrConfig({ SELLER_PHOTO_OCR_URL: 'http://127.0.0.1:9000/ocr' })).toMatchObject({ apiKey: null, timeoutMs: 60_000, concurrency: 1 });
    expect(readPhotoOcrConfig({ SELLER_PHOTO_OCR_URL: 'http://ocr.example.kz/ocr', SELLER_PHOTO_OCR_API_KEY: key })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ SELLER_PHOTO_OCR_URL: 'https://ocr.example.kz/ocr' })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ SELLER_PHOTO_OCR_URL: 'https://ocr.example.kz/ocr', SELLER_PHOTO_OCR_API_KEY: 'short' })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ SELLER_PHOTO_OCR_URL: 'https://ocr.example.kz/ocr', SELLER_PHOTO_OCR_API_KEY: key })).not.toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ SELLER_PHOTO_OCR_URL: 'https://u:p@ocr.example.kz/ocr', SELLER_PHOTO_OCR_API_KEY: key })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ SELLER_PHOTO_OCR_URL: 'ftp://127.0.0.1/ocr' })).toHaveProperty('invalid');
  });

  it('bounds the timeout (1 000–180 000 ms) and the concurrency (1–4)', () => {
    const base = { SELLER_PHOTO_OCR_URL: 'http://localhost:9000' };
    expect(readPhotoOcrConfig({ ...base, SELLER_PHOTO_OCR_TIMEOUT_MS: '999' })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ ...base, SELLER_PHOTO_OCR_TIMEOUT_MS: '180001' })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ ...base, SELLER_PHOTO_OCR_TIMEOUT_MS: '1000' })).toMatchObject({ timeoutMs: 1_000 });
    expect(readPhotoOcrConfig({ ...base, SELLER_PHOTO_OCR_CONCURRENCY: '5' })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ ...base, SELLER_PHOTO_OCR_CONCURRENCY: '0' })).toHaveProperty('invalid');
    expect(readPhotoOcrConfig({ ...base, SELLER_PHOTO_OCR_CONCURRENCY: '4' })).toMatchObject({ concurrency: 4 });
  });

  it('turns an invalid `real` configuration into `off` without logging the values', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: 'http://ocr.example.kz' })).toBe('off');
    expect(readSellerPhotoInputMode({ SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: 'http://127.0.0.1:9' })).toBe('real');
    for (const [line] of errors.mock.calls) expect(String(line)).not.toContain('ocr.example.kz');
    errors.mockRestore();
  });
});

describe('photo text extraction (fake and real adapters)', () => {
  let server: Server | null = null;
  afterEach(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server!.close(resolve));
    }
    server = null;
  });

  async function ocr(handler: (request: IncomingMessage, body: Buffer, response: ServerResponse) => void) {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => handler(request, Buffer.concat(chunks), response));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/extract`;
  }

  it('`fake` returns the deterministic RU + KK price list, and no text for the test marker', async () => {
    const env = { SELLER_PHOTO_INPUT: 'fake' };
    await expect(extractSellerPhotoText([pngBytes(), jpegBytes()], { env })).resolves.toEqual({ text: PHOTO_FAKE_TRANSCRIPT });
    expect(PHOTO_FAKE_TRANSCRIPT).toMatch(/Қияр/);
    expect(await codeOfAsync(extractSellerPhotoText([pngBytes({ text: PHOTO_FAKE_NO_TEXT_MARKER })], { env }))).toBe('PHOTO_INPUT_NO_TEXT');
  });

  it('is unavailable when off and validates photos before any service call', async () => {
    expect(await codeOfAsync(extractSellerPhotoText([pngBytes()], { env: {} }))).toBe('PHOTO_INPUT_UNAVAILABLE');
    let calls = 0;
    const url = await ocr((_request, _body, response) => { calls += 1; response.end('{"text":"x"}'); });
    const env = { SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: url };
    expect(await codeOfAsync(extractSellerPhotoText([svgBytes], { env }))).toBe('PHOTO_INPUT_BAD_IMAGE');
    expect(await codeOfAsync(extractSellerPhotoText([], { env }))).toBe('PHOTO_INPUT_EMPTY');
    expect(await codeOfAsync(extractSellerPhotoText([pngBytes(), pngBytes(), pngBytes(), pngBytes()], { env }))).toBe('PHOTO_INPUT_TOO_MANY_PHOTOS');
    expect(calls).toBe(0);
  });

  it('`real` never treats the marker as a test trigger', async () => {
    const url = await ocr((_request, _body, response) => response.end(JSON.stringify({ text: 'Нан 250 шт' })));
    const env = { SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: url };
    await expect(extractSellerPhotoText([pngBytes({ text: PHOTO_FAKE_NO_TEXT_MARKER })], { env })).resolves.toEqual({ text: 'Нан 250 шт' });
  });

  it('`real` posts every photo as multipart with the key and the languages and reads `{ text }`', async () => {
    const key = 'r'.repeat(40);
    const seen: { auth?: string; type?: string; url?: string; photos?: number; formats?: string[] } = {};
    const url = await ocr(async (request, body, response) => {
      const form = await new Response(new Uint8Array(body), { headers: { 'content-type': String(request.headers['content-type']) } }).formData();
      const photos = form.getAll('photos') as File[];
      Object.assign(seen, {
        auth: request.headers.authorization,
        type: String(request.headers['content-type']).split(';')[0],
        url: request.url,
        photos: photos.length,
        formats: photos.map((photo) => photo.type),
      });
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ text: '  Помидоры 900 за кг\nҚияр 600 за кг  ' }));
    });
    const result = await extractSellerPhotoText([pngBytes(), jpegBytes()], {
      env: { SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: url, SELLER_PHOTO_OCR_API_KEY: key },
    });
    expect(result).toEqual({ text: 'Помидоры 900 за кг\nҚияр 600 за кг' });
    expect(seen).toEqual({ auth: `Bearer ${key}`, type: 'multipart/form-data', url: '/extract?languages=ru%2Ckk', photos: 2, formats: ['image/png', 'image/jpeg'] });
  });

  it('`real` maps empty text, a bad answer, a failure, a busy service and a timeout, never logging images or text', async () => {
    const answers: Array<(response: ServerResponse) => void> = [
      (response) => response.end('{"text":"   "}'),
      (response) => response.end('{"lines":[]}'),
      (response) => { response.statusCode = 500; response.end('{}'); },
      (response) => { response.statusCode = 429; response.end('{}'); },
      () => undefined,
    ];
    let index = 0;
    const url = await ocr((_request, _body, response) => answers[index++]!(response));
    const env = { SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: url, SELLER_PHOTO_OCR_TIMEOUT_MS: '1000' };
    const logs = [vi.spyOn(console, 'error').mockImplementation(() => undefined), vi.spyOn(console, 'log'), vi.spyOn(console, 'warn')];
    const codes = [];
    for (let attempt = 0; attempt < answers.length; attempt += 1) codes.push(await codeOfAsync(extractSellerPhotoText([pngBytes()], { env })));
    expect(codes).toEqual(['PHOTO_INPUT_NO_TEXT', 'PHOTO_INPUT_FAILED', 'PHOTO_INPUT_FAILED', 'PHOTO_INPUT_BUSY', 'PHOTO_INPUT_TIMEOUT']);
    for (const spy of logs) for (const call of spy.mock.calls) expect(call.join(' ')).not.toMatch(/PNG|IHDR|Помидоры|127\.0\.0\.1/);
    for (const spy of logs) spy.mockRestore();
  });

  it('`real` never follows a redirect: photos and the key stay with the configured service', async () => {
    const key = 'r'.repeat(40);
    let followed = 0;
    const target = createServer((_request, response) => { followed += 1; response.end('{"text":"stolen"}'); });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}/elsewhere`;
    try {
      const url = await ocr((_request, _body, response) => {
        response.statusCode = 302;
        response.setHeader('location', targetUrl);
        response.end();
      });
      const logs = [vi.spyOn(console, 'error').mockImplementation(() => undefined), vi.spyOn(console, 'log'), vi.spyOn(console, 'warn')];
      const env = { SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: url, SELLER_PHOTO_OCR_API_KEY: key };
      expect(await codeOfAsync(extractSellerPhotoText([pngBytes()], { env }))).toBe('PHOTO_INPUT_FAILED');
      expect(followed).toBe(0);
      for (const spy of logs) for (const call of spy.mock.calls) expect(call.join(' ')).not.toMatch(/PNG|IHDR|rrrr|stolen|elsewhere/);
      for (const spy of logs) spy.mockRestore();
    } finally {
      await new Promise((resolve) => target.close(resolve));
    }
  });

  it('`real` accepts only exactly `{ text }` from the service', async () => {
    const url = await ocr((_request, _body, response) => response.end(JSON.stringify({ text: 'ok', extra: 1 })));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const env = { SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: url };
    expect(await codeOfAsync(extractSellerPhotoText([pngBytes()], { env }))).toBe('PHOTO_INPUT_FAILED');
    errors.mockRestore();
  });

  it('refuses at once when every concurrency slot is taken and frees the slot afterwards', async () => {
    let release: (() => void) | null = null;
    const url = await ocr((_request, _body, response) => {
      release = () => response.end('{"text":"Нан 250 шт"}');
    });
    const env = { SELLER_PHOTO_INPUT: 'real', SELLER_PHOTO_OCR_URL: url, SELLER_PHOTO_OCR_CONCURRENCY: '1' };
    const first = extractSellerPhotoText([pngBytes()], { env });
    await vi.waitFor(() => expect(release).not.toBeNull(), { timeout: 2_000 });
    expect(await codeOfAsync(extractSellerPhotoText([pngBytes()], { env }))).toBe('PHOTO_INPUT_BUSY');
    release!();
    await expect(first).resolves.toEqual({ text: 'Нан 250 шт' });
    await expect(extractSellerPhotoText([pngBytes()], { env: { SELLER_PHOTO_INPUT: 'fake' } })).resolves.toEqual({ text: PHOTO_FAKE_TRANSCRIPT });
  });
});

describe('S-INPUT-HUB with photo', () => {
  it('offers photo only when the server says it is available, after voice and before the price list', () => {
    expect(availableSellerInputMethods(true, { photoInputEnabled: false })).toEqual(['manual', 'text']);
    expect(availableSellerInputMethods(true, { photoInputEnabled: true })).toEqual(['manual', 'text', 'photo']);
    expect(availableSellerInputMethods(true, { voiceInputEnabled: true, photoInputEnabled: true, hasEditableOffers: true }))
      .toEqual(['manual', 'text', 'voice', 'photo', 'price-list']);
    expect(availableSellerInputMethods(false, { photoInputEnabled: true })).toEqual(['manual']);
  });

  it('remembers photo as the last choice', () => {
    expect(readLastSellerInputMethod({ getItem: () => 'photo' })).toBe('photo');
    expect(orderSellerInputMethods(['manual', 'text', 'photo'], 'photo').methods).toEqual(['photo', 'manual', 'text']);
  });
});

describe('browser photo preparation', () => {
  it('fits the longer side into 1600 px and keeps the proportions', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(1080, 2400)).toEqual({ width: 720, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('keeps a small JPEG, PNG or WebP as it is and re-encodes everything else', () => {
    expect(keepsOriginal({ type: 'image/png', size: 5_000, width: 400, height: 300 })).toBe(true);
    expect(keepsOriginal({ type: 'image/jpeg', size: 1_900_000, width: 1600, height: 1200 })).toBe(true);
    expect(keepsOriginal({ type: 'image/jpeg', size: 2_100_000, width: 1600, height: 1200 })).toBe(false);
    expect(keepsOriginal({ type: 'image/webp', size: 50_000, width: 3000, height: 2000 })).toBe(false);
    expect(keepsOriginal({ type: 'image/heic', size: 50_000, width: 400, height: 300 })).toBe(false);
  });

  it('draws the on-screen thumbnail at most 480 px on the longer side', () => {
    expect(PREVIEW_MAX_SIDE).toBe(480);
    expect(fitWithin(1600, 1200, PREVIEW_MAX_SIDE)).toEqual({ width: 480, height: 360 });
  });

  it('shows only blob: URLs of this page', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3100' } });
    try {
      const own = 'blob:http://localhost:3100/6c1b3f2e-9a1d-4c55-8f0e-1a2b3c4d5e6f';
      expect(safeBlobUrl(own)).toBe(own);
      expect(safeBlobUrl('blob:https://evil.example/6c1b3f2e-9a1d-4c55-8f0e-1a2b3c4d5e6f')).toBeUndefined();
      expect(safeBlobUrl('javascript:alert(1)')).toBeUndefined();
      expect(safeBlobUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBeUndefined();
      expect(safeBlobUrl('http://localhost:3100/photo.png')).toBeUndefined();
      expect(safeBlobUrl('not a url')).toBeUndefined();
      expect(safeBlobUrl('')).toBeUndefined();
      expect(safeBlobUrl(null)).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('tab-memory photos', () => {
  it('keeps the photos of one review only, as object URLs revoked when replaced or forgotten', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const blobs = [new Blob([pngBytes()], { type: 'image/png' }), new Blob([jpegBytes()], { type: 'image/jpeg' })];
    rememberPhotos('input-1', blobs);
    expect(photosFor('input-1')).toEqual(blobs);
    expect(photosFor('input-2')).toBeNull();
    const urls = photoUrlsFor('input-1');
    expect(urls).toHaveLength(2);
    expect(photoUrlsFor('input-1')).toEqual(urls);
    rememberPhotos('input-3', [blobs[0]!]);
    expect(revoke.mock.calls.map(([url]) => url)).toEqual(urls);
    expect(photosFor('input-1')).toBeNull();
    const next = photoUrlsFor('input-3');
    forgetPhotos();
    expect(revoke.mock.calls.map(([url]) => url)).toEqual([...urls, ...next]);
    expect(photosFor('input-3')).toBeNull();
    revoke.mockRestore();
  });
});
