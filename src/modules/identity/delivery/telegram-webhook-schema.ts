import { z } from 'zod';

const startCommandPattern = /^\/start(?:\s+([A-Za-z0-9_-]{16,128}))?\s*$/;

const telegramUserSchema = z.object({
  id: z.number().int().positive(),
  is_bot: z.boolean().optional(),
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
  text: z.string().max(512).optional(),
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
  if (message.text) {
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
