import { z } from 'zod';
import {
  pcmPeak,
  validateVoiceWav,
  VOICE_FAKE_TRANSCRIPT,
  VOICE_LANGUAGE,
  VOICE_SILENCE_PEAK,
  VoiceInputError,
  type VoiceInputEnvironment,
  type WavInfo,
} from '../contracts/seller-voice-input.contract';
import { readSellerVoiceInputMode, readVoiceSttConfig, type VoiceSttConfig } from './voice-config';

// seller-voice-input §4.5–§4.6. Audio and text are held only for the time of this call: nothing is stored or logged.

// Contract §3.6: exactly `{ text }`; any other field means a different service answered.
const sttResponseSchema = z.object({ text: z.string().max(20_000) }).strict();

// One process-wide counter of recognitions in flight; a full house is refused at once (429), never queued.
let active = 0;

function fakeDelayMs(env: VoiceInputEnvironment): number {
  // Test-only pause of the `fake` adapter so the processing screen can be observed; never read in `real` mode.
  const raw = env.SELLER_VOICE_FAKE_DELAY_MS;
  if (!raw || !/^\d+$/.test(raw)) return 0;
  return Math.min(Number(raw), 10_000);
}

async function fakeTranscript(wav: Uint8Array, info: WavInfo, env: VoiceInputEnvironment): Promise<string> {
  const delay = fakeDelayMs(env);
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  return pcmPeak(wav, info) < VOICE_SILENCE_PEAK ? '' : VOICE_FAKE_TRANSCRIPT;
}

async function realTranscript(wav: Uint8Array, config: VoiceSttConfig): Promise<string> {
  const url = new URL(config.url!);
  url.searchParams.set('language', VOICE_LANGUAGE);
  const headers: Record<string, string> = { 'content-type': 'audio/wav', accept: 'application/json' };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: new Blob([new Uint8Array(wav)], { type: 'audio/wav' }),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: 'no-store',
      // The WAV and the key go only to the configured service: a redirect is a failure, never followed.
      redirect: 'error',
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') throw new VoiceInputError('VOICE_INPUT_TIMEOUT');
    console.error('Seller voice STT request failed');
    throw new VoiceInputError('VOICE_INPUT_FAILED');
  }
  if (response.redirected || (response.status >= 300 && response.status < 400)) {
    console.error('Seller voice STT answered with a redirect');
    throw new VoiceInputError('VOICE_INPUT_FAILED');
  }
  if (response.status === 429) throw new VoiceInputError('VOICE_INPUT_BUSY');
  if (!response.ok) {
    console.error(`Seller voice STT answered ${response.status}`);
    throw new VoiceInputError('VOICE_INPUT_FAILED');
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new VoiceInputError('VOICE_INPUT_TIMEOUT');
    body = null;
  }
  const parsed = sttResponseSchema.safeParse(body);
  if (!parsed.success) {
    console.error('Seller voice STT answer does not match { text }');
    throw new VoiceInputError('VOICE_INPUT_FAILED');
  }
  return parsed.data.text;
}

export async function transcribeSellerVoice(
  wav: Uint8Array,
  dependencies: { env?: VoiceInputEnvironment } = {},
): Promise<{ text: string }> {
  const env = dependencies.env ?? process.env;
  const mode = readSellerVoiceInputMode(env);
  if (mode === 'off') throw new VoiceInputError('VOICE_INPUT_UNAVAILABLE');
  const config = readVoiceSttConfig(env, mode === 'real');
  if ('invalid' in config) throw new VoiceInputError('VOICE_INPUT_UNAVAILABLE');
  const info = validateVoiceWav(wav);
  if (active >= config.concurrency) throw new VoiceInputError('VOICE_INPUT_BUSY');
  active += 1;
  try {
    const raw = mode === 'fake' ? await fakeTranscript(wav, info, env) : await realTranscript(wav, config);
    const text = raw.trim();
    if (!text) throw new VoiceInputError('VOICE_INPUT_NO_SPEECH');
    return { text };
  } finally {
    active -= 1;
  }
}
