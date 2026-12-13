// seller-photo-input: test phones that see photo input on the default E2E server (SELLER_PHOTO_INPUT=fake with this
// allowlist). Everyone else on that server keeps photo input off, so every other seller flow runs unchanged.
export const PHOTO_E2E_SLOTS = 10;

export function photoPhone(projectName: string, slot: number): string {
  const band = projectName === 'mobile' ? '591' : '592';
  return `+77000${band}${String(slot).padStart(3, '0')}`;
}

export const PHOTO_E2E_PHONES = ['mobile', 'desktop'].flatMap((project) =>
  Array.from({ length: PHOTO_E2E_SLOTS }, (_, index) => photoPhone(project, index + 1)));
