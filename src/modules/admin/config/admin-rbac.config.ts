export const ADMIN_TEST_MODE_COOKIE_NAME = 'astap_admin_test_mode';
export const ADMIN_ACTION_HEADER = 'x-astap-admin-action';
export const ADMIN_ACTION_HEADER_VALUE = '1';
export const DEFAULT_STEP_UP_MAX_AGE_SECONDS = 600;
export const TEST_MODE_COOKIE_MAX_AGE_SECONDS = 8 * 60 * 60;

export type AdminRbacEnv = Readonly<Record<string, string | undefined>>;

export function isAdminRbacStrict(env: AdminRbacEnv = process.env): boolean {
  return env.ADMIN_RBAC_STRICT?.trim() === '1';
}

export function readStepUpMaxAgeSeconds(env: AdminRbacEnv = process.env): number {
  const raw = env.ADMIN_STEP_UP_MAX_AGE_SECONDS?.trim();
  if (!raw) return DEFAULT_STEP_UP_MAX_AGE_SECONDS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 30 || parsed > 86_400) {
    throw new Error('ADMIN_STEP_UP_MAX_AGE_SECONDS must be an integer between 30 and 86400');
  }
  return parsed;
}

// Per SLICE_CONTRACT §1.2: mask admin phones as `+7 *** ***-XX-XX` in UI and logs.
export function maskAdminPhone(phoneE164: string | null | undefined): string {
  if (!phoneE164) return '—';
  if (/^\+7\d{10}$/.test(phoneE164)) {
    return `+7 *** ***-${phoneE164.slice(-4, -2)}-${phoneE164.slice(-2)}`;
  }
  if (phoneE164.length >= 6) {
    return `${phoneE164.slice(0, 2)} *** ***-${phoneE164.slice(-4, -2)}-${phoneE164.slice(-2)}`;
  }
  return '***';
}

export interface TestModeCookieSpec {
  name: typeof ADMIN_TEST_MODE_COOKIE_NAME;
  value: string;
  httpOnly: true;
  sameSite: 'lax';
  path: '/';
  secure: boolean;
  expires: Date;
  maxAge: number;
}

export function buildTestModeCookie(enabled: boolean, secure: boolean, now: Date = new Date()): TestModeCookieSpec {
  if (!enabled) {
    return {
      name: ADMIN_TEST_MODE_COOKIE_NAME,
      value: '',
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure,
      expires: new Date(0),
      maxAge: 0,
    };
  }
  return {
    name: ADMIN_TEST_MODE_COOKIE_NAME,
    value: '1',
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure,
    expires: new Date(now.getTime() + TEST_MODE_COOKIE_MAX_AGE_SECONDS * 1000),
    maxAge: TEST_MODE_COOKIE_MAX_AGE_SECONDS,
  };
}
