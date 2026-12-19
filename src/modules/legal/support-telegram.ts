import { normalizeTelegramUsername, telegramLink } from '../locations/details/telegram-username';

export type SupportTelegram = {
  readonly username: string;
  readonly handle: string;
  readonly url: string;
};

// Dynamic key lookup prevents Next.js build-time inlining of NEXT_PUBLIC_* on the server,
// so runtime environment changes take effect without rebuilding the container image.
const SUPPORT_TELEGRAM_ENV_KEY = 'NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME';

export function resolveSupportTelegram(raw: string | null | undefined): SupportTelegram | null {
  try {
    const username = normalizeTelegramUsername(raw);
    if (!username) return null;
    return {
      username,
      handle: `@${username}`,
      url: telegramLink(username),
    };
  } catch {
    return null;
  }
}

export function getSupportTelegramFromEnv(): SupportTelegram | null {
  return resolveSupportTelegram(process.env[SUPPORT_TELEGRAM_ENV_KEY]);
}
