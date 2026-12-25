import { z } from 'zod';

const startCommandPattern = /^\/start(?:\s+([A-Za-z0-9_-]{16,128}))?\s*$/;

const telegramUserSchema = z.object({
  id: z.number().int().positive(),
  is_bot: z.boolean().optional(),
  // seller-tg-contact §4.4: optional; an account without a username has none. Never rejects the update.
  username: z.string().max(64).optional(),
});

const telegramChatSchema = z.object({
  id: z.number().int(),
  type: z.enum(['private', 'group', 'supergroup', 'channel']),
});

const telegramContactSchema = z.object({
  phone_number: z.string().min(1).max(64),
  user_id: z.number().int().positive().optional(),
});

const telegramMessageSchema = z.object({
  message_id: z.number().int().optional(),
  from: telegramUserSchema.optional(),
  chat: telegramChatSchema,
  text: z.string().optional(),
  contact: telegramContactSchema.optional(),
});

export const telegramUpdateSchema = z.object({
  update_id: z.number().int(),
  message: telegramMessageSchema.optional(),
});

export type ParsedTelegramUpdate =
  | { kind: 'start'; telegramUserId: number; telegramChatId: number; token: string | null }
  | { kind: 'contact'; telegramUserId: number; telegramChatId: number; contactUserId: number | null; phoneNumber: string }
  | { kind: 'ignore' };

export function parseTelegramWebhookUpdate(payload: unknown): ParsedTelegramUpdate | null {
  const parsed = telegramUpdateSchema.safeParse(payload);
  if (!parsed.success) return null;
  const message = parsed.data.message;
  if (!message || message.chat.type !== 'private' || !message.from || message.from.is_bot) {
    return { kind: 'ignore' };
  }
  if (message.contact) {
    return {
      kind: 'contact',
      telegramUserId: message.from.id,
      telegramChatId: message.chat.id,
      contactUserId: message.contact.user_id ?? null,
      phoneNumber: message.contact.phone_number,
    };
  }
  if (message.text && message.text.length <= 512) {
    const match = startCommandPattern.exec(message.text.trim());
    if (match) {
      return {
        kind: 'start',
        telegramUserId: message.from.id,
        telegramChatId: message.chat.id,
        token: match[1] ?? null,
      };
    }
  }
  return { kind: 'ignore' };
}

// seller-tg-contact §4.4: the sender of a private, non-bot message and its current username (null when the account has
// none). Read for every update so any message of a linked Seller refreshes the contact snapshot; the login flow above is
// unchanged.
export function parseTelegramPrivateSender(payload: unknown): { telegramUserId: number; username: string | null } | null {
  const parsed = telegramUpdateSchema.safeParse(payload);
  if (!parsed.success) return null;
  const message = parsed.data.message;
  if (!message || message.chat.type !== 'private' || !message.from || message.from.is_bot) return null;
  return { telegramUserId: message.from.id, username: message.from.username ?? null };
}

// seller-tg-contact §4.1: `/start pc_<token>` belongs to the point-contact link, every other token to the login flow.
export const TELEGRAM_CONTACT_START_PREFIX = 'pc_';
