import { TelegramContactError } from '@/modules/sellers/telegram-contact/telegram-contact.contract';
import { fail } from '../points/_shared';

// seller-tg-contact §6: known errors of the Telegram contact; anything else is a 503 without details.
export function telegramContactErrorResponse(error: unknown, context: string) {
  if (error instanceof TelegramContactError) return fail(error.code, error.message, error.status);
  console.error(`${context} failed`);
  return fail('TELEGRAM_CONTACT_UNAVAILABLE', 'Подключение Telegram сейчас недоступно.', 503);
}
