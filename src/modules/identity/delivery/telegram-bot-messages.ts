import type { Locale } from '../../../i18n/config';
import type { OtpPurpose } from './otp-delivery';

// Server-only messages for the Telegram OTP bot (0 bytes in the client bundle, O-PERF-I18N).
export function formatOtpCodeMessage(locale: Locale, purpose: OtpPurpose, code: string): string {
  if (locale === 'kk') {
    return purpose === 'point_contact'
      ? `KAIDA.KZ сауда нүктесінің нөмірін растау коды: ${code}\nКод 5 минут жарамды. Кодты ешкімге айтпаңыз.`
      : `KAIDA.KZ кіру коды: ${code}\nКод 5 минут жарамды. Кодты ешкімге айтпаңыз.`;
  }
  return purpose === 'point_contact'
    ? `Код подтверждения номера точки KAIDA.KZ: ${code}\nКод действует 5 минут. Никому не сообщайте этот код.`
    : `Код для входа в KAIDA.KZ: ${code}\nКод действует 5 минут. Никому не сообщайте этот код.`;
}

export function formatShareContactPrompt(locale: Locale): { text: string; buttonText: string } {
  if (locale === 'kk') {
    return {
      text: 'Нөміріңізді растау және кіру кодын алу үшін төмендегі батырманы басыңыз.',
      buttonText: 'Телефон нөмірімен бөлісу',
    };
  }
  return {
    text: 'Нажмите кнопку ниже, чтобы подтвердить свой номер и получить 6-значный код для KAIDA.KZ.',
    buttonText: 'Поделиться номером телефона',
  };
}

export function formatInvalidOrExpiredLinkMessage(locale: Locale): string {
  return locale === 'kk'
    ? 'Сілтеменің мерзімі аяқталды немесе код қолданылып қойды. KAIDA.KZ сайтында жаңа код сұраңыз.'
    : 'Ссылка устарела или код уже использован. Запросите новый код на сайте KAIDA.KZ.';
}

export function formatForeignContactMessage(locale: Locale): string {
  return locale === 'kk'
    ? 'Тек өзіңіздің Telegram нөміріңізді жіберуге болады. Төмендегі батырма арқылы өз нөміріңізбен бөлісіңіз.'
    : 'Поделиться можно только собственным номером Telegram. Нажмите кнопку «Поделиться номером телефона».';
}

export function formatPhoneMismatchMessage(locale: Locale): string {
  return locale === 'kk'
    ? 'Telegram-дағы нөмір KAIDA.KZ сайтында көрсетілген нөмірге сәйкес келмейді. Сайтта дұрыс нөмірді енгізіп, қайта сұраңыз.'
    : 'Номер в Telegram не совпадает с номером, указанным на сайте KAIDA.KZ. Проверьте номер на сайте и запросите код снова.';
}

export function formatStartWithoutTokenMessage(locale: Locale): string {
  return locale === 'kk'
    ? 'Бұл KAIDA.KZ кіру кодын жіберетін бот. Алдымен сайтта нөміріңізді енгізіп, «Код алу» батырмасын басыңыз.'
    : 'Это бот для получения кодов входа KAIDA.KZ. Сначала введите номер на сайте и нажмите «Получить код».';
}
