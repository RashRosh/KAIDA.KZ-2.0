import { encodeWavPcm16 } from './wav-encoder';

// seller-voice-input §4.2: microphone → raw samples in this tab → WAV PCM 16-bit mono 16 kHz on stop.
// The microphone is asked for only after «Начать запись»; nothing is written to any storage.

export type RecorderFailure = 'denied' | 'unavailable' | 'unsupported';

export class RecorderError extends Error {
  constructor(readonly kind: RecorderFailure) {
    super(kind);
    this.name = 'RecorderError';
  }
}

export type FinishedRecording = { wav: Uint8Array<ArrayBuffer>; seconds: number; peak: number };

export type ActiveRecording = {
  // Stops the microphone and returns the WAV.
  stop: () => FinishedRecording;
  // Stops the microphone and drops everything recorded.
  discard: () => void;
};

type AudioContextConstructor = typeof AudioContext;

export function voiceRecordingSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext;
  return Boolean(window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function' && context);
}

function failureOf(error: unknown): RecorderFailure {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  return 'unavailable';
}

// `onInterrupted` runs once when the microphone goes away during recording (a call, unplugged device).
export async function startVoiceRecording(onInterrupted: () => void): Promise<ActiveRecording> {
  if (!voiceRecordingSupported()) throw new RecorderError('unsupported');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (error) {
    throw new RecorderError(failureOf(error));
  }
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext: AudioContextConstructor }).webkitAudioContext;
  const context = new Context();
  const chunks: Float32Array[] = [];
  let finished = false;
  try {
    await context.resume();
  } catch {
    // A context that stays suspended records nothing; the empty result is reported as «слишком короткая».
  }
  const source = context.createMediaStreamSource(stream);
  // ScriptProcessor keeps the whole recorder in one file; its output stays silent, so nothing is played back.
  const processor = context.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (event) => {
    if (!finished) chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  };
  source.connect(processor);
  processor.connect(context.destination);
  const track = stream.getAudioTracks()[0];
  const ended = () => { if (!finished) onInterrupted(); };
  track?.addEventListener('ended', ended);

  function release() {
    finished = true;
    track?.removeEventListener('ended', ended);
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      processor.disconnect();
    } catch {
      // Already disconnected.
    }
    for (const item of stream.getTracks()) item.stop();
    void context.close().catch(() => undefined);
  }

  return {
    stop() {
      const rate = context.sampleRate;
      release();
      const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const samples = new Float32Array(length);
      let offset = 0;
      let peak = 0;
      for (const chunk of chunks) {
        samples.set(chunk, offset);
        offset += chunk.length;
        for (const value of chunk) if (Math.abs(value) > peak) peak = Math.abs(value);
      }
      chunks.length = 0;
      return { wav: encodeWavPcm16(samples, rate), seconds: length / rate, peak };
    },
    discard() {
      release();
      chunks.length = 0;
    },
  };
}
