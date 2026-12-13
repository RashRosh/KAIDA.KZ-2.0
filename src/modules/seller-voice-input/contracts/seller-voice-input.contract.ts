// seller-voice-input (S18, P2-09): the audio format, its limits and the error codes of
// `POST /api/seller/voice-input/transcriptions`. Recognition creates only text; drafts come from the existing text input.

export const sellerVoiceInputModes = ['off', 'fake', 'real'] as const;
export type SellerVoiceInputMode = typeof sellerVoiceInputModes[number];

export type VoiceInputEnvironment = Readonly<Record<string, string | undefined>>;

// D-1 = A: WAV PCM 16-bit, mono, 16 kHz; at most 60 s (the server allows half a second for encoder rounding).
export const VOICE_SAMPLE_RATE = 16_000;
export const VOICE_MAX_BYTES = 2_000_000;
export const VOICE_MIN_SECONDS = 0.5;
export const VOICE_MAX_SECONDS = 60;
export const VOICE_MAX_SECONDS_ACCEPTED = 60.5;
// D-2 = A: recognition in the first slice is configured for Russian speech.
export const VOICE_LANGUAGE = 'ru';
// A peak below this share of full scale counts as silence (no speech is sent for recognition).
export const VOICE_SILENCE_PEAK = 0.01;

// `fake` recognition: deterministic text for CI and the local stand; the existing text input turns it into drafts.
export const VOICE_FAKE_TRANSCRIPT = 'Картошка 250 за кг. Укроп 200 шт. Сыр 2900 за упаковку 400 г.';

export const voiceInputErrorStatus = {
  VOICE_INPUT_UNAVAILABLE: 503,
  VOICE_INPUT_TOO_LARGE: 413,
  VOICE_INPUT_BAD_AUDIO: 400,
  VOICE_INPUT_TOO_SHORT: 422,
  VOICE_INPUT_TOO_LONG: 422,
  VOICE_INPUT_NO_SPEECH: 422,
  VOICE_INPUT_BUSY: 429,
  VOICE_INPUT_TIMEOUT: 503,
  VOICE_INPUT_FAILED: 503,
} as const;

export type VoiceInputErrorCode = keyof typeof voiceInputErrorStatus;

const messages: Record<VoiceInputErrorCode, string> = {
  VOICE_INPUT_UNAVAILABLE: 'Голосовой ввод сейчас недоступен.',
  VOICE_INPUT_TOO_LARGE: 'Запись слишком большая.',
  VOICE_INPUT_BAD_AUDIO: 'Запись в неподдерживаемом формате.',
  VOICE_INPUT_TOO_SHORT: 'Запись слишком короткая.',
  VOICE_INPUT_TOO_LONG: 'Запись длиннее минуты.',
  VOICE_INPUT_NO_SPEECH: 'Речь не распознана.',
  VOICE_INPUT_BUSY: 'Сервис распознавания занят.',
  VOICE_INPUT_TIMEOUT: 'Сервис распознавания не ответил вовремя.',
  VOICE_INPUT_FAILED: 'Не удалось распознать запись.',
};

export class VoiceInputError extends Error {
  readonly status: number;
  constructor(readonly code: VoiceInputErrorCode) {
    super(messages[code]);
    this.name = 'VoiceInputError';
    this.status = voiceInputErrorStatus[code];
  }
}

export type WavInfo = {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataBytes: number;
  durationSeconds: number;
};

function ascii(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);
}

// Reads the RIFF/WAVE chunks. Returns null for anything that is not 16-bit PCM mono 16 kHz with a complete data chunk.
export function parseWavHeader(bytes: Uint8Array): WavInfo | null {
  if (bytes.byteLength < 44 || ascii(bytes, 0) !== 'RIFF' || ascii(bytes, 8) !== 'WAVE') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let format: { audioFormat: number; channels: number; sampleRate: number; blockAlign: number; bitsPerSample: number } | null = null;
  while (offset + 8 <= bytes.byteLength) {
    const id = ascii(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.byteLength) return null;
      format = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        blockAlign: view.getUint16(body + 12, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!format || body + size > bytes.byteLength) return null;
      const valid = format.audioFormat === 1 && format.channels === 1 && format.sampleRate === VOICE_SAMPLE_RATE
        && format.bitsPerSample === 16 && format.blockAlign === 2 && size % 2 === 0;
      if (!valid) return null;
      return {
        sampleRate: format.sampleRate,
        channels: format.channels,
        bitsPerSample: format.bitsPerSample,
        dataOffset: body,
        dataBytes: size,
        durationSeconds: size / (format.sampleRate * format.blockAlign),
      };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

// Server checks before any recognition call (contract §4.6): size, format, duration.
export function validateVoiceWav(bytes: Uint8Array): WavInfo {
  if (bytes.byteLength > VOICE_MAX_BYTES) throw new VoiceInputError('VOICE_INPUT_TOO_LARGE');
  const info = parseWavHeader(bytes);
  if (!info) throw new VoiceInputError('VOICE_INPUT_BAD_AUDIO');
  if (info.durationSeconds < VOICE_MIN_SECONDS) throw new VoiceInputError('VOICE_INPUT_TOO_SHORT');
  if (info.durationSeconds > VOICE_MAX_SECONDS_ACCEPTED) throw new VoiceInputError('VOICE_INPUT_TOO_LONG');
  return info;
}

// The loudest sample as a share of full scale (0..1).
export function pcmPeak(bytes: Uint8Array, info: Pick<WavInfo, 'dataOffset' | 'dataBytes'>): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let peak = 0;
  for (let offset = info.dataOffset; offset + 1 < info.dataOffset + info.dataBytes; offset += 2) {
    const value = Math.abs(view.getInt16(offset, true));
    if (value > peak) peak = value;
  }
  return peak / 32_768;
}
