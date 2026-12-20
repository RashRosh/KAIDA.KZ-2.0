export interface TelegramBotApiConfig {
  botToken: string;
  apiBaseUrl: URL;
}

export interface TelegramSendMessagePayload {
  chat_id: number;
  text: string;
  reply_markup?:
    | {
        keyboard: Array<Array<{ text: string; request_contact?: boolean }>>;
        resize_keyboard?: boolean;
        one_time_keyboard?: boolean;
      }
    | {
        remove_keyboard: true;
      };
}

export type TelegramApiCallResult =
  | { ok: true }
  | { ok: false; status: number; forbidden: boolean };

const TELEGRAM_TIMEOUT_MS = 5_000;

export async function sendTelegramBotMessage(
  config: TelegramBotApiConfig,
  payload: TelegramSendMessagePayload,
): Promise<TelegramApiCallResult> {
  const base = config.apiBaseUrl.href.replace(/\/+$/, '');
  const url = `${base}/bot${config.botToken}/sendMessage`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    if (response.ok) {
      const body = await response.json().catch(() => null) as { ok?: boolean; error_code?: number } | null;
      if (!body || body.ok === true) return { ok: true };
      const code = typeof body.error_code === 'number' ? body.error_code : 502;
      return { ok: false, status: code, forbidden: code === 403 };
    }
    const body = await response.json().catch(() => null) as { error_code?: number } | null;
    const status = body?.error_code ?? response.status;
    return { ok: false, status, forbidden: status === 403 || response.status === 403 };
  } catch {
    return { ok: false, status: 503, forbidden: false };
  }
}

// seller-tg-contact §4.4: reads the current username of a Telegram account by its stable id. `not_found` is Telegram's
// `400 chat not found` (the account is deleted or unreachable); anything else that fails is `unavailable` and changes nothing.
export type TelegramGetChatResult =
  | { ok: true; username: string | null }
  | { ok: false; reason: 'not_found' | 'unavailable' };

export async function getTelegramChat(config: TelegramBotApiConfig, chatId: number): Promise<TelegramGetChatResult> {
  const base = config.apiBaseUrl.href.replace(/\/+$/, '');
  const url = `${base}/bot${config.botToken}/getChat`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId }),
      redirect: 'error',
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    const body = await response.json().catch(() => null) as {
      ok?: boolean;
      error_code?: number;
      result?: { username?: unknown };
    } | null;
    if (response.ok && body?.ok === true) {
      const username = body.result?.username;
      return { ok: true, username: typeof username === 'string' && username !== '' ? username : null };
    }
    const status = typeof body?.error_code === 'number' ? body.error_code : response.status;
    return { ok: false, reason: status === 400 ? 'not_found' : 'unavailable' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}
