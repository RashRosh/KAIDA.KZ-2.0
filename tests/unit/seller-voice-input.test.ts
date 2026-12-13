import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  availableSellerInputMethods,
  orderSellerInputMethods,
  readLastSellerInputMethod,
} from '../../src/app/seller/_components/input-hub';
import { encodeWavPcm16, pcmPeak } from '../../src/app/seller/_components/wav-encoder';
import {
  forgetVoiceRecording,
  rememberVoiceRecording,
  voiceRecordingFor,
} from '../../src/app/seller/_components/voice-memory';
import {
  isSellerVoiceInputEnabledFor,
  isVoiceInputAvailableForPhone,
  readSellerVoiceInputMode,
  readVoiceSttConfig,
} from '../../src/modules/seller-voice-input/application/voice-config';
import { transcribeSellerVoice } from '../../src/modules/seller-voice-input/application/transcribe-voice';
import {
  parseWavHeader,
  validateVoiceWav,
  VOICE_FAKE_TRANSCRIPT,
  VOICE_MAX_BYTES,
  VoiceInputError,
} from '../../src/modules/seller-voice-input/contracts/seller-voice-input.contract';

// A WAV written by hand (independent of the encoder under test): PCM, `channels`, `rate`, `bits`, `samples` frames.
function handWav({ rate = 16_000, channels = 1, bits = 16, format = 1, seconds = 1, amplitude = 8_000 } = {}) {
  const frames = Math.round(rate * seconds);
  const blockAlign = channels * (bits / 8);
  const dataBytes = frames * blockAlign;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(format, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * blockAlign, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bits, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  if (bits === 16) {
    for (let i = 0; i < frames * channels; i += 1) buffer.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, 44 + i * 2);
  }
  return new Uint8Array(buffer);
}

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof VoiceInputError ? error.code : 'unexpected';
  }
}

describe('voice WAV checks (contract §4.5)', () => {
  it('reads a 16-bit PCM mono 16 kHz header and its duration', () => {
    const info = parseWavHeader(handWav({ seconds: 2.5 }));
    expect(info).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16, dataOffset: 44, dataBytes: 80_000 });
    expect(info?.durationSeconds).toBe(2.5);
  });

  it('rejects what is not a WAV or not 16 kHz mono 16-bit PCM', () => {
    expect(codeOf(() => validateVoiceWav(new TextEncoder().encode('not a wav file at all, just text bytes here....')))).toBe('VOICE_INPUT_BAD_AUDIO');
    expect(codeOf(() => validateVoiceWav(handWav({ rate: 44_100 })))).toBe('VOICE_INPUT_BAD_AUDIO');
    expect(codeOf(() => validateVoiceWav(handWav({ channels: 2 })))).toBe('VOICE_INPUT_BAD_AUDIO');
    expect(codeOf(() => validateVoiceWav(handWav({ bits: 8 })))).toBe('VOICE_INPUT_BAD_AUDIO');
    expect(codeOf(() => validateVoiceWav(handWav({ format: 3 })))).toBe('VOICE_INPUT_BAD_AUDIO');
    expect(codeOf(() => validateVoiceWav(new Uint8Array(0)))).toBe('VOICE_INPUT_BAD_AUDIO');
    const truncated = handWav({ seconds: 1 }).slice(0, 1_000);
    expect(codeOf(() => validateVoiceWav(truncated))).toBe('VOICE_INPUT_BAD_AUDIO');
  });

  it('bounds the size and the duration: under 0.5 s, over 60 s, over 2 000 000 bytes', () => {
    expect(codeOf(() => validateVoiceWav(handWav({ seconds: 0.4 })))).toBe('VOICE_INPUT_TOO_SHORT');
    expect(codeOf(() => validateVoiceWav(handWav({ seconds: 0.5 })))).toBeNull();
    expect(codeOf(() => validateVoiceWav(handWav({ seconds: 60 })))).toBeNull();
    expect(codeOf(() => validateVoiceWav(handWav({ seconds: 60.6 })))).toBe('VOICE_INPUT_TOO_LONG');
    expect(VOICE_MAX_BYTES).toBe(2_000_000);
    expect(codeOf(() => validateVoiceWav(new Uint8Array(2_000_001)))).toBe('VOICE_INPUT_TOO_LARGE');
  });

  it('maps every error code to its HTTP status', () => {
    const statuses = Object.fromEntries([
      'VOICE_INPUT_UNAVAILABLE', 'VOICE_INPUT_TOO_LARGE', 'VOICE_INPUT_BAD_AUDIO', 'VOICE_INPUT_TOO_SHORT', 'VOICE_INPUT_TOO_LONG',
      'VOICE_INPUT_NO_SPEECH', 'VOICE_INPUT_BUSY', 'VOICE_INPUT_TIMEOUT', 'VOICE_INPUT_FAILED',
    ].map((code) => [code, new VoiceInputError(code as never).status]));
    expect(statuses).toEqual({
      VOICE_INPUT_UNAVAILABLE: 503, VOICE_INPUT_TOO_LARGE: 413, VOICE_INPUT_BAD_AUDIO: 400, VOICE_INPUT_TOO_SHORT: 422,
      VOICE_INPUT_TOO_LONG: 422, VOICE_INPUT_NO_SPEECH: 422, VOICE_INPUT_BUSY: 429, VOICE_INPUT_TIMEOUT: 503, VOICE_INPUT_FAILED: 503,
    });
  });
});

describe('browser WAV encoder', () => {
  it('encodes 48 kHz float samples as 16 kHz mono 16-bit PCM that the server accepts', () => {
    const samples = new Float32Array(48_000 * 2).map((_, i) => Math.sin(i / 10) * 0.5);
    const wav = encodeWavPcm16(samples, 48_000);
    const info = validateVoiceWav(wav);
    expect(info).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16 });
    expect(info.durationSeconds).toBeCloseTo(2, 2);
    expect(wav.byteLength).toBe(44 + 32_000 * 2);
    expect(pcmPeak(wav, info)).toBeGreaterThan(0.4);
  });

  it('keeps 16 kHz input as is and clips out-of-range samples', () => {
    const wav = encodeWavPcm16(new Float32Array([0, 2, -2, 0.5]), 16_000);
    const view = new DataView(wav.buffer);
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true), view.getInt16(50, true)])
      .toEqual([0, 32_767, -32_768, 16_384]);
  });

  it('a minute of audio stays under the server limit', () => {
    const wav = encodeWavPcm16(new Float32Array(44_100 * 60), 44_100);
    expect(wav.byteLength).toBeLessThan(VOICE_MAX_BYTES);
    expect(pcmPeak(wav, validateVoiceWav(wav))).toBe(0);
  });
});

describe('voice configuration (contract §4.6)', () => {
  const user = { id: 'user-1', phoneE164: '+77001112233' };
  const key = 'k'.repeat(32);

  it('is off by default and when the value is unknown', () => {
    expect(readSellerVoiceInputMode({})).toBe('off');
    expect(readSellerVoiceInputMode({ SELLER_VOICE_INPUT: 'on' })).toBe('off');
    expect(readSellerVoiceInputMode({ SELLER_VOICE_INPUT: 'fake' })).toBe('fake');
  });

  it('needs text input for the same seller', () => {
    expect(isSellerVoiceInputEnabledFor(user, { SELLER_VOICE_INPUT: 'fake' })).toBe(false);
    expect(isSellerVoiceInputEnabledFor(user, { SELLER_VOICE_INPUT: 'fake', SELLER_TEXT_INPUT: 'fake' })).toBe(true);
    expect(isSellerVoiceInputEnabledFor(user, { SELLER_VOICE_INPUT: 'off', SELLER_TEXT_INPUT: 'fake' })).toBe(false);
    expect(isSellerVoiceInputEnabledFor(null, { SELLER_VOICE_INPUT: 'fake', SELLER_TEXT_INPUT: 'fake' })).toBe(false);
  });

  it('applies the voice allowlist by user id or login phone', () => {
    const env = { SELLER_VOICE_INPUT: 'fake', SELLER_TEXT_INPUT: 'fake', SELLER_VOICE_INPUT_ALLOWLIST: ' +77001112233 , other ' };
    expect(isSellerVoiceInputEnabledFor(user, env)).toBe(true);
    expect(isSellerVoiceInputEnabledFor({ id: 'other', phoneE164: '+77000000000' }, env)).toBe(true);
    expect(isSellerVoiceInputEnabledFor({ id: 'x', phoneE164: '+77000000000' }, env)).toBe(false);
    expect(isVoiceInputAvailableForPhone('+77001112233', env)).toBe(true);
    expect(isVoiceInputAvailableForPhone('+77000000001', env)).toBe(false);
  });

  it('accepts http only for a loopback STT and needs a 32-character key elsewhere', () => {
    expect(readVoiceSttConfig({ SELLER_VOICE_STT_URL: 'http://127.0.0.1:9000/stt' })).toMatchObject({ apiKey: null, timeoutMs: 60_000, concurrency: 1 });
    expect(readVoiceSttConfig({ SELLER_VOICE_STT_URL: 'http://stt.example.kz/stt', SELLER_VOICE_STT_API_KEY: key })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ SELLER_VOICE_STT_URL: 'https://stt.example.kz/stt' })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ SELLER_VOICE_STT_URL: 'https://stt.example.kz/stt', SELLER_VOICE_STT_API_KEY: 'short' })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ SELLER_VOICE_STT_URL: 'https://stt.example.kz/stt', SELLER_VOICE_STT_API_KEY: key })).not.toHaveProperty('invalid');
    expect(readVoiceSttConfig({ SELLER_VOICE_STT_URL: 'https://u:p@stt.example.kz/stt', SELLER_VOICE_STT_API_KEY: key })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ SELLER_VOICE_STT_URL: 'ftp://127.0.0.1/stt' })).toHaveProperty('invalid');
  });

  it('bounds the timeout (1 000–180 000 ms) and the concurrency (1–4)', () => {
    const base = { SELLER_VOICE_STT_URL: 'http://localhost:9000' };
    expect(readVoiceSttConfig({ ...base, SELLER_VOICE_STT_TIMEOUT_MS: '999' })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ ...base, SELLER_VOICE_STT_TIMEOUT_MS: '180001' })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ ...base, SELLER_VOICE_STT_TIMEOUT_MS: '1000' })).toMatchObject({ timeoutMs: 1_000 });
    expect(readVoiceSttConfig({ ...base, SELLER_VOICE_STT_CONCURRENCY: '5' })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ ...base, SELLER_VOICE_STT_CONCURRENCY: '0' })).toHaveProperty('invalid');
    expect(readVoiceSttConfig({ ...base, SELLER_VOICE_STT_CONCURRENCY: '4' })).toMatchObject({ concurrency: 4 });
  });

  it('turns an invalid `real` configuration into `off`', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(readSellerVoiceInputMode({ SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: 'http://stt.example.kz' })).toBe('off');
    expect(readSellerVoiceInputMode({ SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: 'http://127.0.0.1:9' })).toBe('real');
    for (const [line] of errors.mock.calls) expect(String(line)).not.toContain('stt.example.kz');
    errors.mockRestore();
  });
});

describe('voice transcription (fake and real adapters)', () => {
  let server: Server | null = null;
  afterEach(async () => {
    if (server) await new Promise((resolve) => server!.close(resolve));
    server = null;
  });

  async function stt(handler: (request: IncomingMessage, body: Buffer, response: ServerResponse) => void) {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => handler(request, Buffer.concat(chunks), response));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/transcribe`;
  }

  async function codeOfAsync(run: Promise<unknown>) {
    try {
      await run;
      return null;
    } catch (error) {
      return error instanceof VoiceInputError ? error.code : String(error);
    }
  }

  it('`fake` returns the deterministic transcript for speech and no speech for silence', async () => {
    const env = { SELLER_VOICE_INPUT: 'fake' };
    await expect(transcribeSellerVoice(handWav(), { env })).resolves.toEqual({ text: VOICE_FAKE_TRANSCRIPT });
    expect(await codeOfAsync(transcribeSellerVoice(handWav({ amplitude: 0 }), { env }))).toBe('VOICE_INPUT_NO_SPEECH');
  });

  it('is unavailable when off and validates audio before any STT call', async () => {
    expect(await codeOfAsync(transcribeSellerVoice(handWav(), { env: {} }))).toBe('VOICE_INPUT_UNAVAILABLE');
    let calls = 0;
    const url = await stt((_request, _body, response) => { calls += 1; response.end('{"text":"x"}'); });
    const env = { SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: url };
    expect(await codeOfAsync(transcribeSellerVoice(handWav({ rate: 8_000 }), { env }))).toBe('VOICE_INPUT_BAD_AUDIO');
    expect(await codeOfAsync(transcribeSellerVoice(handWav({ seconds: 0.2 }), { env }))).toBe('VOICE_INPUT_TOO_SHORT');
    expect(calls).toBe(0);
  });

  it('`real` posts the WAV with the key and the language and reads `{ text }`', async () => {
    const key = 'r'.repeat(40);
    const seen: { auth?: string; type?: string; url?: string; bytes?: number } = {};
    const url = await stt((request, body, response) => {
      Object.assign(seen, { auth: request.headers.authorization, type: request.headers['content-type'], url: request.url, bytes: body.length });
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ text: '  Картошка 250 за кг  ' }));
    });
    const wav = handWav();
    const result = await transcribeSellerVoice(wav, { env: { SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: url, SELLER_VOICE_STT_API_KEY: key } });
    expect(result).toEqual({ text: 'Картошка 250 за кг' });
    expect(seen).toEqual({ auth: `Bearer ${key}`, type: 'audio/wav', url: '/transcribe?language=ru', bytes: wav.byteLength });
  });

  it('`real` maps empty text, a bad answer, a failure, a busy service and a timeout', async () => {
    const answers: Array<(response: ServerResponse) => void> = [
      (response) => response.end('{"text":"   "}'),
      (response) => response.end('{"words":[]}'),
      (response) => { response.statusCode = 500; response.end('{}'); },
      (response) => { response.statusCode = 429; response.end('{}'); },
      () => undefined,
    ];
    let index = 0;
    const url = await stt((_request, _body, response) => answers[index++]!(response));
    const env = { SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: url, SELLER_VOICE_STT_TIMEOUT_MS: '1000' };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const codes = [];
    for (let attempt = 0; attempt < answers.length; attempt += 1) codes.push(await codeOfAsync(transcribeSellerVoice(handWav(), { env })));
    expect(codes).toEqual(['VOICE_INPUT_NO_SPEECH', 'VOICE_INPUT_FAILED', 'VOICE_INPUT_FAILED', 'VOICE_INPUT_BUSY', 'VOICE_INPUT_TIMEOUT']);
    for (const call of errors.mock.calls) expect(call.join(' ')).not.toMatch(/RIFF|Картошка/);
    errors.mockRestore();
    server?.closeAllConnections();
  });

  it('`real` never follows a redirect: the WAV and the key stay with the configured service', async () => {
    const key = 'r'.repeat(40);
    let followed = 0;
    const target = createServer((_request, response) => { followed += 1; response.end('{"text":"stolen"}'); });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}/elsewhere`;
    try {
      const url = await stt((_request, _body, response) => {
        response.statusCode = 302;
        response.setHeader('location', targetUrl);
        response.end();
      });
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const env = { SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: url, SELLER_VOICE_STT_API_KEY: key };
      expect(await codeOfAsync(transcribeSellerVoice(handWav(), { env }))).toBe('VOICE_INPUT_FAILED');
      expect(followed).toBe(0);
      for (const call of errors.mock.calls) expect(call.join(' ')).not.toMatch(/RIFF|rrrr|stolen|elsewhere/);
      errors.mockRestore();
    } finally {
      await new Promise((resolve) => target.close(resolve));
    }
  });

  it('`real` accepts only exactly `{ text }` from the service', async () => {
    const url = await stt((_request, _body, response) => response.end(JSON.stringify({ text: 'ok', extra: 1 })));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const env = { SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: url };
    expect(await codeOfAsync(transcribeSellerVoice(handWav(), { env }))).toBe('VOICE_INPUT_FAILED');
    errors.mockRestore();
  });

  it('refuses at once when every concurrency slot is taken and frees the slot afterwards', async () => {
    let release: (() => void) | null = null;
    const url = await stt((_request, _body, response) => {
      release = () => response.end('{"text":"Укроп 200 шт"}');
    });
    const env = { SELLER_VOICE_INPUT: 'real', SELLER_VOICE_STT_URL: url, SELLER_VOICE_STT_CONCURRENCY: '1' };
    const first = transcribeSellerVoice(handWav(), { env });
    await vi.waitFor(() => expect(release).not.toBeNull(), { timeout: 2_000 });
    expect(await codeOfAsync(transcribeSellerVoice(handWav(), { env }))).toBe('VOICE_INPUT_BUSY');
    release!();
    await expect(first).resolves.toEqual({ text: 'Укроп 200 шт' });
    await expect(transcribeSellerVoice(handWav(), { env: { SELLER_VOICE_INPUT: 'fake' } })).resolves.toEqual({ text: VOICE_FAKE_TRANSCRIPT });
  });
});

describe('S-INPUT-HUB with voice', () => {
  it('offers voice only when the server says it is available, after text and before the price list', () => {
    expect(availableSellerInputMethods(true, { voiceInputEnabled: false })).toEqual(['manual', 'text']);
    expect(availableSellerInputMethods(true, { voiceInputEnabled: true, hasEditableOffers: true })).toEqual(['manual', 'text', 'voice', 'price-list']);
    expect(availableSellerInputMethods(false, { voiceInputEnabled: true })).toEqual(['manual']);
  });

  it('remembers voice as the last choice', () => {
    expect(readLastSellerInputMethod({ getItem: () => 'voice' })).toBe('voice');
    expect(orderSellerInputMethods(['manual', 'text', 'voice'], 'voice').methods).toEqual(['voice', 'manual', 'text']);
  });
});

describe('tab-memory recording', () => {
  it('keeps one recording for its review only, without browser storage', () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
    rememberVoiceRecording('input-1', blob);
    expect(voiceRecordingFor('input-1')).toBe(blob);
    expect(voiceRecordingFor('input-2')).toBeNull();
    forgetVoiceRecording();
    expect(voiceRecordingFor('input-1')).toBeNull();
  });
});
