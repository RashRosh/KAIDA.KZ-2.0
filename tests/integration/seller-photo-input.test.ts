import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as postExtraction } from '../../src/app/api/seller/photo-input/extractions/route';
import { POST as postTextInput } from '../../src/app/api/seller/text-input/route';
import type { Database } from '../../src/db/client';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import {
  PHOTO_FAKE_NO_TEXT_MARKER,
  PHOTO_FAKE_TRANSCRIPT,
} from '../../src/modules/seller-photo-input/contracts/seller-photo-input.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { jpegBytes, pngBytes, svgBytes } from '../support/photo-fixtures';
import { connectTestDatabase, testDatabaseUrl } from './database';

const T0 = new Date('2026-12-13T08:00:00.000Z');
const userId = '50000000-0000-4000-8000-000000590001';
const phone = '+77000590001';
const sessionToken = 'seller-photo-input-590001';
const ENV_KEYS = [
  'DATABASE_URL', 'SELLER_TEXT_INPUT', 'SELLER_PHOTO_INPUT', 'SELLER_PHOTO_INPUT_ALLOWLIST', 'SELLER_PHOTO_FAKE_DELAY_MS',
  'SELLER_PHOTO_OCR_CONCURRENCY',
] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];

type Part = { bytes: Uint8Array; type?: string; name?: string } | string;

function photoRequest(parts: Part[], { token = sessionToken as string | null, field = 'photos' } = {}) {
  const form = new FormData();
  for (const part of parts) {
    if (typeof part === 'string') form.append(field, part);
    else form.append(field, new Blob([new Uint8Array(part.bytes)], { type: part.type ?? 'image/png' }), part.name ?? 'photo.png');
  }
  const headers = new Headers();
  if (token) headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
  return new NextRequest('http://localhost/api/seller/photo-input/extractions', { method: 'POST', headers, body: form });
}

function rawRequest(body: Uint8Array, contentType: string, extraHeaders: Record<string, string> = {}) {
  const headers = new Headers({ 'content-type': contentType, cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`, ...extraHeaders });
  return new NextRequest('http://localhost/api/seller/photo-input/extractions', { method: 'POST', headers, body: new Uint8Array(body) });
}

async function codeOf(response: Response) {
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = await response.json() as { error?: { code?: string } };
  return { status: response.status, code: body.error?.code ?? null };
}

async function cleanupUser() {
  const bySeller = 'SELECT id FROM sellers WHERE owner_user_id=$1';
  await pool.query(`DELETE FROM seller_text_submissions WHERE seller_id IN (${bySeller})`, [userId]);
  await pool.query(`DELETE FROM offer_drafts WHERE seller_id IN (${bySeller})`, [userId]);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${bySeller})`, [userId]);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${bySeller})`, [userId]);
  await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [userId]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [userId]);
  await pool.query('DELETE FROM users WHERE id=$1 OR phone_e164=$2', [userId, phone]);
}

async function fixture({ seller = true } = {}) {
  await cleanupUser();
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, $3)', [userId, phone, T0]);
  await pool.query(
    'INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)',
    ['60000000-0000-4000-8000-000000590001', userId, digestSessionToken(sessionToken), T0, new Date('2030-12-13T08:00:00.000Z')],
  );
  if (!seller) return null;
  await setupSeller(userId, {
    seller: { displayName: 'Photo seller' },
    location: { name: 'Photo point', type: 'shop', addressText: 'Almaty' },
  }, { database: db });
  return (await pool.query('SELECT id FROM locations WHERE seller_id IN (SELECT id FROM sellers WHERE owner_user_id=$1)', [userId])).rows[0].id as string;
}

// Row counts of every table in the schema: recognition must leave all of them as they were.
async function databaseSnapshot() {
  const { rows } = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name");
  const counts: Record<string, number> = {};
  for (const { table_name: table } of rows as { table_name: string }[]) {
    counts[table] = Number((await pool.query(`SELECT count(*)::int AS count FROM "${table}"`)).rows[0].count);
  }
  return counts;
}

function setEnv(values: Partial<Record<typeof ENV_KEYS[number], string>>) {
  for (const key of ENV_KEYS) if (key !== 'DATABASE_URL') delete process.env[key];
  Object.assign(process.env, values);
}

const png = { bytes: pngBytes(), type: 'image/png', name: 'list-1.png' };
const jpeg = { bytes: jpegBytes(400), type: 'image/jpeg', name: 'list-2.jpg' };

beforeAll(async () => {
  const guardedUrl = testDatabaseUrl();
  ({ db, pool } = await connectTestDatabase());
  process.env.DATABASE_URL = guardedUrl;
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await cleanupUser();
  await pool.end();
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

describe('POST /api/seller/photo-input/extractions', () => {
  it('answers 401 without a session and 503 while photo input is off (the default)', async () => {
    await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT: 'fake' });
    expect(await codeOf(await postExtraction(photoRequest([png], { token: null })))).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
    setEnv({ SELLER_TEXT_INPUT: 'fake' });
    expect(await codeOf(await postExtraction(photoRequest([png])))).toEqual({ status: 503, code: 'PHOTO_INPUT_UNAVAILABLE' });
  });

  it('is unavailable without text input and for a seller outside the allowlist', async () => {
    await fixture();
    setEnv({ SELLER_PHOTO_INPUT: 'fake' });
    expect(await codeOf(await postExtraction(photoRequest([png])))).toEqual({ status: 503, code: 'PHOTO_INPUT_UNAVAILABLE' });
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT: 'fake', SELLER_PHOTO_INPUT_ALLOWLIST: '+77000590999' });
    expect(await codeOf(await postExtraction(photoRequest([png])))).toEqual({ status: 503, code: 'PHOTO_INPUT_UNAVAILABLE' });
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT: 'fake', SELLER_PHOTO_INPUT_ALLOWLIST: phone });
    expect((await postExtraction(photoRequest([png]))).status).toBe(200);
  });

  it('needs a seller profile', async () => {
    await fixture({ seller: false });
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT: 'fake' });
    expect(await codeOf(await postExtraction(photoRequest([png])))).toEqual({ status: 409, code: 'SELLER_REQUIRED' });
  });

  it('checks the request size, the count, each size and the real format before recognition', async () => {
    await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT: 'fake' });
    expect(await codeOf(await postExtraction(rawRequest(new Uint8Array(6_500_001), 'multipart/form-data; boundary=x'))))
      .toEqual({ status: 413, code: 'PHOTO_INPUT_TOO_LARGE' });
    expect(await codeOf(await postExtraction(photoRequest([{ bytes: jpegBytes(2_000_001), type: 'image/jpeg' }]))))
      .toEqual({ status: 413, code: 'PHOTO_INPUT_TOO_LARGE' });
    expect(await codeOf(await postExtraction(photoRequest([])))).toEqual({ status: 400, code: 'PHOTO_INPUT_EMPTY' });
    expect(await codeOf(await postExtraction(photoRequest([png, png, png, png])))).toEqual({ status: 400, code: 'PHOTO_INPUT_TOO_MANY_PHOTOS' });
    expect(await codeOf(await postExtraction(photoRequest([png, { bytes: svgBytes, type: 'image/png', name: 'fake.png' }]))))
      .toEqual({ status: 400, code: 'PHOTO_INPUT_BAD_IMAGE' });
    expect(await codeOf(await postExtraction(photoRequest(['not a file'])))).toEqual({ status: 400, code: 'PHOTO_INPUT_BAD_IMAGE' });
    expect(await codeOf(await postExtraction(rawRequest(pngBytes(), 'image/png')))).toEqual({ status: 400, code: 'PHOTO_INPUT_BAD_IMAGE' });
    expect(await codeOf(await postExtraction(photoRequest([{ bytes: pngBytes({ text: PHOTO_FAKE_NO_TEXT_MARKER }) }]))))
      .toEqual({ status: 422, code: 'PHOTO_INPUT_NO_TEXT' });
  });

  it('refuses a second recognition while the only slot is busy', async () => {
    await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT: 'fake', SELLER_PHOTO_FAKE_DELAY_MS: '400', SELLER_PHOTO_OCR_CONCURRENCY: '1' });
    const first = postExtraction(photoRequest([png]));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await codeOf(await postExtraction(photoRequest([png])))).toEqual({ status: 429, code: 'PHOTO_INPUT_BUSY' });
    expect((await first).status).toBe(200);
  });

  it('returns the text without writing anything, and the same text makes drafts without any buyer photo', async () => {
    const locationId = await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_PHOTO_INPUT: 'fake' });
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'info')];
    const before = await databaseSnapshot();
    const response = await postExtraction(photoRequest([png, jpeg]));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { text } = await response.json() as { text: string };
    expect(text).toBe(PHOTO_FAKE_TRANSCRIPT);
    expect(await databaseSnapshot()).toEqual(before);
    for (const spy of logs) for (const call of spy.mock.calls) expect(call.map(String).join(' ')).not.toMatch(/PNG|IHDR|JFIF|Помидоры|Қияр/);

    const headers = new Headers({ 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` });
    const parsed = await postTextInput(new NextRequest('http://localhost/api/seller/text-input', {
      method: 'POST', headers, body: JSON.stringify({ text, requestId: '9b1f3c2e-58a1-4d1e-8c55-000000590001', locationId }),
    }));
    expect(parsed.status).toBe(201);
    const result = await parsed.json() as { drafts: { payload: { title: string; price: string } }[] };
    expect(result.drafts.map(({ payload }) => [payload.title, payload.price]).sort()).toEqual([
      ['Нан', '250'], ['Помидоры', '900'], ['Сүт', '450'], ['Қияр', '600'],
    ]);
    // CJM P2-10.2: the source photos never become buyer photos — no photo rows of any kind appear.
    const after = await databaseSnapshot();
    for (const table of ['photos', 'offer_photos', 'seller_change_item_photos']) expect(after[table]).toBe(before[table]);
  });
});
