import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { AuthError } from '../contracts/auth.contract';
import { loadIdentityConfig, type IdentityConfig } from '../config/identity.config';
import {
  digestOpaqueLinkToken,
  encryptOtpEnvelope,
  generateOpaqueLinkToken,
} from '../crypto/otp-envelope';
import { systemIdentityClock, type IdentityClock } from '../time/identity-clock';
import type { OtpDelivery, OtpDeliveryInput, TelegramOtpDeliveryReceipt } from './otp-delivery';
import { sendTelegramBotMessage } from './telegram-bot-api';
import { formatOtpCodeMessage } from './telegram-bot-messages';
import {
  createTelegramOtpLinkToken,
  deleteTelegramOtpLink,
  findTelegramOtpLink,
} from './telegram-otp.repository';

export interface TelegramOtpDeliveryConfig {
  botToken: string;
  botUsername: string;
  apiBaseUrl: URL;
}

export interface TelegramOtpDeliveryDependencies {
  database?: Database;
  clock?: IdentityClock;
  identityConfig?: IdentityConfig;
}

export function createTelegramOtpDelivery(
  telegramConfig: TelegramOtpDeliveryConfig,
  dependencies: TelegramOtpDeliveryDependencies = {},
): OtpDelivery<TelegramOtpDeliveryReceipt> {
  return {
    async deliver(input: OtpDeliveryInput): Promise<TelegramOtpDeliveryReceipt> {
      const db = dependencies.database ?? getDatabase();
      const clock = dependencies.clock ?? systemIdentityClock;
      const identityConfig = dependencies.identityConfig ?? loadIdentityConfig();
      const purpose = input.purpose ?? 'login';
      const locale = input.locale ?? 'ru';

      const existingLink = await findTelegramOtpLink(db, input.phoneE164);
      if (existingLink) {
        const sendResult = await sendTelegramBotMessage(telegramConfig, {
          chat_id: existingLink.telegramChatId,
          text: formatOtpCodeMessage(locale, purpose, input.code),
        });
        if (sendResult.ok) {
          return {
            mode: 'telegram',
            status: 'sent',
            botUsername: telegramConfig.botUsername,
          };
        }
        if (sendResult.forbidden) {
          // User blocked the bot or deleted the chat: remove stale link and fall back to fresh deep-link.
          await deleteTelegramOtpLink(db, input.phoneE164);
        } else {
          throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код в Telegram. Попробуйте ещё раз.');
        }
      }

      const rawToken = generateOpaqueLinkToken();
      const tokenDigest = digestOpaqueLinkToken(rawToken);
      const codeEncrypted = encryptOtpEnvelope(
        identityConfig.otpHmacSecret,
        { purpose, challengeId: input.challengeId, phoneE164: input.phoneE164 },
        input.code,
      );
      const now = clock();
      await createTelegramOtpLinkToken(db, {
        tokenDigest,
        purpose,
        challengeId: input.challengeId,
        phoneE164: input.phoneE164,
        codeEncrypted,
        locale,
        createdAt: now,
        expiresAt: input.expiresAt,
      });

      return {
        mode: 'telegram',
        status: 'link_required',
        botUsername: telegramConfig.botUsername,
        botUrl: `https://t.me/${telegramConfig.botUsername}?start=${rawToken}`,
      };
    },
  };
}
