// seller-tg-contact §4/§6: the Seller's Telegram contact linked through the KAIDA bot. No view ever carries the stable
// Telegram user id, the chat id or a token digest.
export type TelegramContactCheck = 'ok' | 'no_username' | 'not_found' | 'unavailable';

export type TelegramContactView = {
  status: 'none' | 'linked';
  // the current username snapshot; null when the linked account has none
  username: string | null;
  // the last successful check of the username against the stable id (ISO)
  checkedAt: string | null;
  // whether the KAIDA bot is configured (OTP_DELIVERY_MODE=telegram with a valid bot config)
  botAvailable: boolean;
  // the result of a check made by this very request (lazy or manual refresh), if any
  lastCheck?: TelegramContactCheck;
};

export type TelegramContactLinkView = { botUrl: string; expiresAt: string };

export type TelegramContactErrorCode =
  | 'SELLER_REQUIRED'
  | 'TELEGRAM_CONTACT_UNAVAILABLE'
  | 'TELEGRAM_CONTACT_RATE_LIMITED'
  | 'TELEGRAM_CHECK_UNAVAILABLE'
  | 'TELEGRAM_NOT_LINKED'
  | 'TELEGRAM_BOT_REQUIRED';

const messages: Record<TelegramContactErrorCode, string> = {
  SELLER_REQUIRED: 'Сначала создайте продавца.',
  TELEGRAM_CONTACT_UNAVAILABLE: 'Подключение Telegram сейчас недоступно.',
  TELEGRAM_CONTACT_RATE_LIMITED: 'Слишком часто. Попробуйте чуть позже.',
  TELEGRAM_CHECK_UNAVAILABLE: 'Не удалось проверить Telegram, попробуйте позже.',
  TELEGRAM_NOT_LINKED: 'Сначала подключите Telegram через бота KAIDA.',
  TELEGRAM_BOT_REQUIRED: 'Telegram подключается только через бота KAIDA.',
};

const statuses: Record<TelegramContactErrorCode, number> = {
  SELLER_REQUIRED: 403,
  TELEGRAM_CONTACT_UNAVAILABLE: 503,
  TELEGRAM_CONTACT_RATE_LIMITED: 429,
  TELEGRAM_CHECK_UNAVAILABLE: 503,
  TELEGRAM_NOT_LINKED: 409,
  TELEGRAM_BOT_REQUIRED: 400,
};

export class TelegramContactError extends Error {
  readonly status: number;
  constructor(readonly code: TelegramContactErrorCode) {
    super(messages[code]);
    this.name = 'TelegramContactError';
    this.status = statuses[code];
  }
}
