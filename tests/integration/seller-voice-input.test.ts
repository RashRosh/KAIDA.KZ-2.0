import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as postTranscription } from '../../src/app/api/seller/voice-input/transcriptions/route';
import { POST as postTextInput } from '../../src/app/api/seller/text-input/route';
import type { Database } from '../../src/db/client';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { VOICE_FAKE_TRANSCRIPT } from '../../src/modules/seller-voice-input/contracts/seller-voice-input.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase, testDatabaseUrl } from './database';

const T0 = new Date('2026-12-13T08:00:00.000Z');
const userId = '50000000-0000-4000-8000-000000580001';
const phone = '+77000580001';
const sessionToken = 'seller-voice-input-580001';
const ENV_KEYS = [
  'DATABASE_URL', 'SELLER_TEXT_INPUT', 'SELLER_VOICE_INPUT', 'SELLER_VOICE_INPUT_ALLOWLIST', 'SELLER_VOICE_FAKE_DELAY_MS',
  'SELLER_VOICE_STT_CONCURRENCY',
] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];

function wav({ seconds = 1.5, amplitude = 6_000, rate = 16_000 } = {}) {
  const frames = Math.round(rate * seconds);
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + frames * 2, 4);
  buffer.write('WAVEfmt ', 8, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i += 1) buffer.writeInt16LE(Math.round(Math.sin(i / 8) * amplitude), 44 + i * 2);
  return buffer;
}

function audioRequest(body: Uint8Array, token: string | null = sessionToken) {
  const headers = new Headers({ 'content-type': 'audio/wav' });
  if (token) headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
  return new NextRequest('http://localhost/api/seller/voice-input/transcriptions', { method: 'POST', headers, body: new Uint8Array(body) });
}

async function codeOf(response: Response) {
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
    ['60000000-0000-4000-8000-000000580001', userId, digestSessionToken(sessionToken), T0, new Date('2030-12-13T08:00:00.000Z')],
  );
  if (!seller) return null;
  await setupSeller(userId, {
    seller: { displayName: 'Voice seller' },
    location: { name: 'Voice point', type: 'shop', addressText: 'Almaty' },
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

describe('POST /api/seller/voice-input/transcriptions', () => {
  it('answers 401 without a session and 503 while voice is off (the default)', async () => {
    await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT: 'fake' });
    expect(await codeOf(await postTranscription(audioRequest(wav(), null)))).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
    setEnv({ SELLER_TEXT_INPUT: 'fake' });
    expect(await codeOf(await postTranscription(audioRequest(wav())))).toEqual({ status: 503, code: 'VOICE_INPUT_UNAVAILABLE' });
  });

  it('is unavailable without text input and for a seller outside the allowlist', async () => {
    await fixture();
    setEnv({ SELLER_VOICE_INPUT: 'fake' });
    expect(await codeOf(await postTranscription(audioRequest(wav())))).toEqual({ status: 503, code: 'VOICE_INPUT_UNAVAILABLE' });
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT: 'fake', SELLER_VOICE_INPUT_ALLOWLIST: '+77000580999' });
    expect(await codeOf(await postTranscription(audioRequest(wav())))).toEqual({ status: 503, code: 'VOICE_INPUT_UNAVAILABLE' });
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT: 'fake', SELLER_VOICE_INPUT_ALLOWLIST: phone });
    expect((await postTranscription(audioRequest(wav()))).status).toBe(200);
  });

  it('needs a seller profile', async () => {
    await fixture({ seller: false });
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT: 'fake' });
    expect(await codeOf(await postTranscription(audioRequest(wav())))).toEqual({ status: 409, code: 'SELLER_REQUIRED' });
  });

  it('checks size, format and duration before recognition', async () => {
    await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT: 'fake' });
    expect(await codeOf(await postTranscription(audioRequest(new Uint8Array(2_000_001))))).toEqual({ status: 413, code: 'VOICE_INPUT_TOO_LARGE' });
    expect(await codeOf(await postTranscription(audioRequest(new TextEncoder().encode('{"text":"hello"}'))))).toEqual({ status: 400, code: 'VOICE_INPUT_BAD_AUDIO' });
    expect(await codeOf(await postTranscription(audioRequest(wav({ rate: 44_100 }))))).toEqual({ status: 400, code: 'VOICE_INPUT_BAD_AUDIO' });
    expect(await codeOf(await postTranscription(audioRequest(wav({ seconds: 0.3 }))))).toEqual({ status: 422, code: 'VOICE_INPUT_TOO_SHORT' });
    expect(await codeOf(await postTranscription(audioRequest(wav({ seconds: 61 }))))).toEqual({ status: 422, code: 'VOICE_INPUT_TOO_LONG' });
    expect(await codeOf(await postTranscription(audioRequest(wav({ amplitude: 0 }))))).toEqual({ status: 422, code: 'VOICE_INPUT_NO_SPEECH' });
  });

  it('refuses a second recognition while the only slot is busy', async () => {
    await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT: 'fake', SELLER_VOICE_FAKE_DELAY_MS: '400', SELLER_VOICE_STT_CONCURRENCY: '1' });
    const first = postTranscription(audioRequest(wav()));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await codeOf(await postTranscription(audioRequest(wav())))).toEqual({ status: 429, code: 'VOICE_INPUT_BUSY' });
    expect((await first).status).toBe(200);
  });

  it('returns the text without writing anything, and the same text makes drafts through text input', async () => {
    const locationId = await fixture();
    setEnv({ SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT: 'fake' });
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'info')];
    const before = await databaseSnapshot();
    const response = await postTranscription(audioRequest(wav()));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { text } = await response.json() as { text: string };
    expect(text).toBe(VOICE_FAKE_TRANSCRIPT);
    expect(await databaseSnapshot()).toEqual(before);
    for (const spy of logs) for (const call of spy.mock.calls) expect(call.map(String).join(' ')).not.toMatch(/RIFF|Картошка/);

    const headers = new Headers({ 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` });
    const parsed = await postTextInput(new NextRequest('http://localhost/api/seller/text-input', {
      method: 'POST', headers, body: JSON.stringify({ text, requestId: '9b1f3c2e-58a1-4d1e-8c55-000000580001', locationId }),
    }));
    expect(parsed.status).toBe(201);
    const result = await parsed.json() as { drafts: { payload: { title: string; price: string } }[] };
    expect(result.drafts.map(({ payload }) => [payload.title, payload.price]).sort()).toEqual([
      ['Картошка', '250'], ['Сыр', '2900'], ['Укроп', '200'],
    ]);
  });
});
