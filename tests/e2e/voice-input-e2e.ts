// seller-voice-input: test phones that see voice input on the default E2E server (SELLER_VOICE_INPUT=fake with this
// allowlist). Everyone else on that server keeps voice off, so every other seller flow runs unchanged.
export const VOICE_E2E_SLOTS = 8;

export function voicePhone(projectName: string, slot: number): string {
  const band = projectName === 'mobile' ? '581' : '582';
  return `+77000${band}${String(slot).padStart(3, '0')}`;
}

export const VOICE_E2E_PHONES = ['mobile', 'desktop'].flatMap((project) =>
  Array.from({ length: VOICE_E2E_SLOTS }, (_, index) => voicePhone(project, index + 1)));
