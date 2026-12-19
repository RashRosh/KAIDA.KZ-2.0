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
