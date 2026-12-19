import { normalizeKzPhone } from '../../identity/phone/normalize-phone';

export type PilotSellerAllowlistMode = 'off' | 'allowlist';

export type PilotSellerAllowlistEnvironment = Readonly<Record<string, string | undefined>>;

export function parsePilotSellerAllowlistMode(raw: string | undefined): PilotSellerAllowlistMode {
  const trimmed = (raw ?? '').trim().toLowerCase();
  if (trimmed === '' || trimmed === 'off') return 'off';
  if (trimmed === 'allowlist') return 'allowlist';
  // Fail-closed: an unrecognized non-empty value does not silently open seller registration.
  return 'allowlist';
}

export function readPilotSellerAllowlistMode(env: PilotSellerAllowlistEnvironment = process.env): PilotSellerAllowlistMode {
  return parsePilotSellerAllowlistMode(env.PILOT_SELLER_ALLOWLIST_MODE);
}

export function parsePilotSellerEnvPhones(raw: string | undefined): ReadonlySet<string> {
  if (raw === undefined || raw.trim() === '') return new Set();
  const entries = raw.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
  return new Set(entries.map((entry) => {
    try {
      return normalizeKzPhone(entry);
    } catch {
      throw new Error('PILOT_SELLER_PHONES must be a comma-separated list of Kazakhstan phone numbers');
    }
  }));
}

export function readPilotSellerEnvPhones(env: PilotSellerAllowlistEnvironment = process.env): ReadonlySet<string> {
  return parsePilotSellerEnvPhones(env.PILOT_SELLER_PHONES);
}
