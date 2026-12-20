import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { otpPolicy } from '../application/otp-policy';
import { loadIdentityConfig, type IdentityConfig } from '../config/identity.config';
import { decryptOtpEnvelope, digestOpaqueLinkToken } from '../crypto/otp-envelope';
import { InvalidPhoneError, normalizeKzPhone } from '../phone/normalize-phone';
import { systemIdentityClock, type IdentityClock } from '../time/identity-clock';
import { sendTelegramBotMessage, type TelegramBotApiConfig } from './telegram-bot-api';
import {
  formatForeignContactMessage,
  formatInvalidOrExpiredLinkMessage,
  formatOtpCodeMessage,
  formatPhoneMismatchMessage,
  formatShareContactPrompt,
  formatStartWithoutTokenMessage,
} from './telegram-bot-messages';
import {
  bindPendingTelegramUserToToken,
  claimTokenForTelegramDelivery,
  findActivePendingTokenForTelegramUser,
} from './telegram-otp.repository';
import { handleTelegramContactStart, recordTelegramContactSighting } from '../../sellers/telegram-contact/telegram-contact.application';
import { parseTelegramPrivateSender, parseTelegramWebhookUpdate, TELEGRAM_CONTACT_START_PREFIX } from './telegram-webhook-schema';

export interface TelegramWebhookDependencies {
  telegramConfig: TelegramBotApiConfig;
  database?: Database;
  clock?: IdentityClock;
  identityConfig?: IdentityConfig;
}

export async function handleTelegramWebhookUpdate(
  payload: unknown,
  dependencies: TelegramWebhookDependencies,
): Promise<{ status: 200 | 400 }> {
  const update = parseTelegramWebhookUpdate(payload);
  if (!update) return { status: 400 };

  const db = dependencies.database ?? getDatabase();
  const clock = dependencies.clock ?? systemIdentityClock;
  const sender = parseTelegramPrivateSender(payload);

  // seller-tg-contact: `/start pc_<token>` is the point-contact link — its own tables, never the login link below.
  if (update.kind === 'start' && update.token?.startsWith(TELEGRAM_CONTACT_START_PREFIX)) {
    await handleTelegramContactStart({
      token: update.token,
      telegramUserId: update.telegramUserId,
      telegramChatId: update.telegramChatId,
      username: sender?.username ?? null,
    }, { telegramConfig: dependencies.telegramConfig, database: db, clock });
    return { status: 200 };
  }

  // seller-tg-contact (D-3 = A): any other private message of a linked Seller refreshes the contact username. Best effort:
  // the login flow never depends on it.
  if (sender) {
    try {
      await recordTelegramContactSighting(sender, { database: db, clock });
    } catch {
      console.error('Telegram contact username refresh failed');
    }
  }
  if (update.kind === 'ignore') return { status: 200 };
  const identityConfig = dependencies.identityConfig ?? loadIdentityConfig();
  const maxFailures = otpPolicy(identityConfig).maxFailures;
  const now = clock();

  if (update.kind === 'start') {
    if (!update.token) {
      await sendTelegramBotMessage(dependencies.telegramConfig, {
        chat_id: update.telegramChatId,
        text: formatStartWithoutTokenMessage('ru'),
        reply_markup: { remove_keyboard: true },
      });
      return { status: 200 };
    }

    const tokenDigest = digestOpaqueLinkToken(update.token);
    const bound = await bindPendingTelegramUserToToken(db, tokenDigest, update.telegramUserId, now, maxFailures);
    if (!bound.ok) {
      await sendTelegramBotMessage(dependencies.telegramConfig, {
        chat_id: update.telegramChatId,
        text: formatInvalidOrExpiredLinkMessage(bound.locale),
        reply_markup: { remove_keyboard: true },
      });
      return { status: 200 };
    }

    const prompt = formatShareContactPrompt(bound.locale);
    await sendTelegramBotMessage(dependencies.telegramConfig, {
      chat_id: update.telegramChatId,
      text: prompt.text,
      reply_markup: {
        keyboard: [[{ text: prompt.buttonText, request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
    return { status: 200 };
  }

  // Contact shared: enforce contact.user_id === message.from.id to prevent forwarded-contact spoofing.
  if (update.contactUserId === null || update.contactUserId !== update.telegramUserId) {
    const pending = await findActivePendingTokenForTelegramUser(db, update.telegramUserId, now);
    await sendTelegramBotMessage(dependencies.telegramConfig, {
      chat_id: update.telegramChatId,
      text: formatForeignContactMessage(pending?.locale ?? 'ru'),
      reply_markup: { remove_keyboard: true },
    });
    return { status: 200 };
  }

  let contactPhoneE164: string;
  try {
    contactPhoneE164 = normalizeKzPhone(update.phoneNumber);
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      const pending = await findActivePendingTokenForTelegramUser(db, update.telegramUserId, now);
      await sendTelegramBotMessage(dependencies.telegramConfig, {
        chat_id: update.telegramChatId,
        text: formatPhoneMismatchMessage(pending?.locale ?? 'ru'),
        reply_markup: { remove_keyboard: true },
      });
      return { status: 200 };
    }
    throw error;
  }

  const claimed = await claimTokenForTelegramDelivery(db, {
    telegramUserId: update.telegramUserId,
    telegramChatId: update.telegramChatId,
    contactPhoneE164,
    now,
    maxFailures,
  });

  if (claimed.status === 'not_found') {
    await sendTelegramBotMessage(dependencies.telegramConfig, {
      chat_id: update.telegramChatId,
      text: formatInvalidOrExpiredLinkMessage(claimed.locale),
      reply_markup: { remove_keyboard: true },
    });
    return { status: 200 };
  }

  if (claimed.status === 'phone_mismatch') {
    await sendTelegramBotMessage(dependencies.telegramConfig, {
      chat_id: update.telegramChatId,
      text: formatPhoneMismatchMessage(claimed.locale),
      reply_markup: { remove_keyboard: true },
    });
    return { status: 200 };
  }

  const code = decryptOtpEnvelope(
    identityConfig.otpHmacSecret,
    { purpose: claimed.purpose, challengeId: claimed.challengeId, phoneE164: claimed.phoneE164 },
    claimed.codeEncrypted,
  );
  await sendTelegramBotMessage(dependencies.telegramConfig, {
    chat_id: update.telegramChatId,
    text: formatOtpCodeMessage(claimed.locale, claimed.purpose, code),
    reply_markup: { remove_keyboard: true },
  });
  return { status: 200 };
}
