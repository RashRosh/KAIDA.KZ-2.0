export type SupportWhatsapp = {
  readonly phone: string;
  readonly displayPhone: string;
  readonly url: string;
};

// Dynamic key lookup prevents Next.js build-time inlining of NEXT_PUBLIC_* on the server,
// so runtime environment changes take effect without rebuilding the container image.
// Never defaults to any personal number: unset or invalid values stay fail-closed (null).
const SUPPORT_WHATSAPP_ENV_KEY = 'NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE';

// E.164 digits (10..15 digits, first digit 1..9), optionally preceded by '+' and grouped by single spaces or hyphens.
const SUPPORT_WHATSAPP_PATTERN = /^\+?[1-9](?:[ -]?\d){9,14}$/;

export function resolveSupportWhatsapp(raw: string | null | undefined): SupportWhatsapp | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !SUPPORT_WHATSAPP_PATTERN.test(trimmed)) return null;
  const phone = trimmed.replace(/\D/g, '');
  if (phone.length < 10 || phone.length > 15) return null;
  return {
    phone,
    displayPhone: `+${phone}`,
    url: `https://wa.me/${phone}`,
  };
}

export function getSupportWhatsappFromEnv(): SupportWhatsapp | null {
  return resolveSupportWhatsapp(process.env[SUPPORT_WHATSAPP_ENV_KEY]);
}
