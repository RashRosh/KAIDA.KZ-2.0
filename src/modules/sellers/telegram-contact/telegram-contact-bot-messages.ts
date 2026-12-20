import type { Locale } from '../../../i18n/config';

// seller-tg-contact §4.1: server-only replies of the KAIDA bot to `/start pc_<token>` (0 bytes in the client bundle).
export function formatTelegramContactLinkedMessage(locale: Locale, username: string | null): string {
  if (username === null) {
    return locale === 'kk'
      ? 'Telegram KAIDA.KZ-ке қосылды, бірақ аккаунтыңызда пайдаланушы аты жоқ. Оны Telegram баптауларында орнатып, KAIDA.KZ кабинетінде «Қазір жаңарту» батырмасын басыңыз.'
      : 'Telegram подключён к KAIDA.KZ, но у вашего аккаунта нет имени пользователя. Задайте его в настройках Telegram, затем нажмите «Обновить сейчас» в кабинете KAIDA.KZ.';
  }
  return locale === 'kk'
    ? `Telegram @${username} KAIDA.KZ-ке қосылды. Кабинетке оралып, Telegram көрсетілетін нүктелерді таңдаңыз.`
    : `Telegram @${username} подключён к KAIDA.KZ. Вернитесь в кабинет и выберите точки, где показывать Telegram.`;
}

export function formatTelegramContactLinkExpiredMessage(locale: Locale): string {
  return locale === 'kk'
    ? 'Сілтеменің мерзімі өтті. KAIDA.KZ сатушы кабинетінен жаңа сілтеме алыңыз.'
    : 'Ссылка устарела. Получите новую в кабинете продавца KAIDA.KZ.';
}
