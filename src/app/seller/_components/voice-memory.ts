// seller-voice-input D-3 = A: the recording lives only in the memory of this tab. A module variable survives
// client-side navigation to the drafts screen and disappears with a reload or the tab; nothing goes to any storage.
let memo: { inputId: string; blob: Blob } | null = null;

export function rememberVoiceRecording(inputId: string, blob: Blob) {
  memo = { inputId, blob };
}

export function voiceRecordingFor(inputId: string | null): Blob | null {
  return memo && inputId && memo.inputId === inputId ? memo.blob : null;
}

export function forgetVoiceRecording() {
  memo = null;
}
