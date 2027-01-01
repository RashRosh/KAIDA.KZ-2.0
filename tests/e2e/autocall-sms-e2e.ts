// Loopback E2E settings shared by playwright.config.ts and autocall-sms-otp.spec.ts.
export const SMS_AUTH_SERVER_PORT = 3103;
export const SMS_AUTH_BASE_URL = `http://127.0.0.1:${SMS_AUTH_SERVER_PORT}`;

export const AUTOCALL_STUB_PORT = 3197;
export const AUTOCALL_STUB_BASE_URL = `http://127.0.0.1:${AUTOCALL_STUB_PORT}`;

// Test-only loopback stub token & opt-in flag (never used outside isolated E2E with IDENTITY_COOKIE_SECURE=false).
export const E2E_AUTOCALL_API_TOKEN = 'e2e_autocall_sms_stub_token_00000000';
export const E2E_AUTOCALL_ALLOW_LOOPBACK_MOCK = '1';

export function smsAuthPhone(projectName: string, slot: number): string {
  const prefix = projectName === 'mobile' ? '944' : '945';
  return `+7700${prefix}00${String(slot).padStart(2, '0')}`;
}
