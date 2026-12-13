import { NextRequest, NextResponse } from 'next/server';
import { getOwnedSeller } from '@/modules/sellers/application/get-owned-seller';
import { isSellerVoiceInputEnabledFor } from '@/modules/seller-voice-input/application/voice-config';
import { transcribeSellerVoice } from '@/modules/seller-voice-input/application/transcribe-voice';
import { VOICE_MAX_BYTES, VoiceInputError } from '@/modules/seller-voice-input/contracts/seller-voice-input.contract';
import { jsonError, noStore, sellerUser } from '../../cards/_shared';

export const runtime = 'nodejs';
// Longer than the largest STT timeout (180 s).
export const maxDuration = 200;

function voiceError(error: VoiceInputError) {
  return jsonError(error.code, error.message, error.status);
}

// Reads at most VOICE_MAX_BYTES + 1 bytes: a larger body is refused without being held in memory whole.
async function readLimitedBody(request: NextRequest): Promise<Uint8Array | 'tooLarge'> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > VOICE_MAX_BYTES) return 'tooLarge';
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > VOICE_MAX_BYTES) {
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

// seller-voice-input §4.6: session → voice access → seller → size → format and duration → free slot → STT → `{ text }`.
// Nothing is written to the database, files or logs; the audio and the text live only for this request.
export async function POST(request: NextRequest): Promise<Response> {
  const user = await sellerUser(request);
  if (user instanceof Response) return user;
  if (!isSellerVoiceInputEnabledFor(user)) return voiceError(new VoiceInputError('VOICE_INPUT_UNAVAILABLE'));

  try {
    if (!await getOwnedSeller(user.id)) return jsonError('SELLER_REQUIRED', 'Сначала создайте торговую точку.', 409);
  } catch {
    console.error('Seller voice input seller lookup failed');
    return voiceError(new VoiceInputError('VOICE_INPUT_FAILED'));
  }

  let body: Uint8Array | 'tooLarge';
  try {
    body = await readLimitedBody(request);
  } catch {
    return voiceError(new VoiceInputError('VOICE_INPUT_BAD_AUDIO'));
  }
  if (body === 'tooLarge') return voiceError(new VoiceInputError('VOICE_INPUT_TOO_LARGE'));

  try {
    const result = await transcribeSellerVoice(body);
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    if (error instanceof VoiceInputError) return voiceError(error);
    console.error('Seller voice transcription failed');
    return voiceError(new VoiceInputError('VOICE_INPUT_FAILED'));
  }
}
