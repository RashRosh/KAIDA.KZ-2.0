import { VOICE_SAMPLE_RATE } from '../../../modules/seller-voice-input/contracts/seller-voice-input.contract';

export { pcmPeak } from '../../../modules/seller-voice-input/contracts/seller-voice-input.contract';

// seller-voice-input §4.5: the browser turns the recording into WAV PCM 16-bit, mono, 16 kHz (60 s ≈ 1.9 MB).
// Samples are averaged down to 16 kHz; nothing is written anywhere but the returned bytes.
export function resampleTo16k(samples: Float32Array, inputRate: number): Float32Array {
  if (inputRate === VOICE_SAMPLE_RATE) return samples;
  const ratio = inputRate / VOICE_SAMPLE_RATE;
  const length = Math.floor(samples.length / ratio);
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((index + 1) * ratio)));
    let sum = 0;
    for (let at = start; at < end; at += 1) sum += samples[at]!;
    output[index] = sum / (end - start);
  }
  return output;
}

export function encodeWavPcm16(samples: Float32Array, inputRate: number): Uint8Array<ArrayBuffer> {
  const pcm = resampleTo16k(samples, inputRate);
  const dataBytes = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true);
  view.setUint32(28, VOICE_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < pcm.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[index]!));
    view.setInt16(44 + index * 2, sample < 0 ? Math.round(sample * 32_768) : Math.round(sample * 32_767), true);
  }
  return new Uint8Array(buffer);
}
