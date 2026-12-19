// P2 (pilot-auth-telegram-otp) E2E settings shared by playwright.config.ts and pilot-auth-telegram-otp.spec.ts.
export const PILOT_AUTH_SERVER_PORT = 3102;
export const PILOT_AUTH_BASE_URL = `http://127.0.0.1:${PILOT_AUTH_SERVER_PORT}`;

export const TELEGRAM_STUB_PORT = 3198;
export const TELEGRAM_STUB_BASE_URL = `http://127.0.0.1:${TELEGRAM_STUB_PORT}`;

// Test-only loopback stub values (never used outside E2E).
export const E2E_TELEGRAM_BOT_TOKEN = '999000111:AAH_e2e_telegram_stub_token_000000';
export const E2E_TELEGRAM_BOT_USERNAME = 'kaida_e2e_auth_bot';
export const E2E_TELEGRAM_WEBHOOK_SECRET = 'e2e_telegram_webhook_secret_000000000000';

export function pilotAuthPhone(projectName: string, slot: number): string {
  const prefix = projectName === 'mobile' ? '942' : '943';
  return `+7700${prefix}00${String(slot).padStart(2, '0')}`;
}

export const PILOT_AUTH_OPERATOR_PHONES = ['mobile', 'desktop'].flatMap((project) => [
  pilotAuthPhone(project, 1),
  pilotAuthPhone(project, 9),
]);
