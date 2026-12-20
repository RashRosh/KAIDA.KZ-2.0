import { z } from 'zod';
import { TELEGRAM_USERNAME_PATTERN } from './telegram-username';

const e164 = z.string().regex(/^\+[1-9][0-9]{1,14}$/);

// Buyer-facing contacts of a point: only numbers the Seller has verified; an empty set is omitted, never `{}`.
export const pointPublicContactsSchema = z.object({
  phoneE164: e164.optional(),
  whatsappPhoneE164: e164.optional(),
  // seller-tg-contact (D-1 = A): only the Seller's bot-linked, recently checked username; KAIDA builds the link.
  telegramUsername: z.string().regex(TELEGRAM_USERNAME_PATTERN).optional(),
}).strict().refine((contacts) => Object.keys(contacts).length > 0, { message: 'At least one point contact is required' });

export type PointPublicContacts = z.infer<typeof pointPublicContactsSchema>;

// seller-tg-contact §4.4: without a successful check of the username against the stable Telegram id for 30 days the button
// is hidden until the next successful check (the old name may have passed to someone else).
export const TELEGRAM_CONTACT_FRESH_MS = 30 * 24 * 60 * 60 * 1000;

export type PointTelegramState = {
  // the point's username snapshot
  telegramUsername?: string | null;
  // set while the point shows the Seller's bot-linked Telegram (locations.telegram_verified_at)
  telegramVerifiedAt?: Date | null;
  // the last successful check of the Seller's linked account (seller_telegram_contacts.username_checked_at)
  telegramCheckedAt?: Date | null;
};

// D-1 = A: a typed username (no bot link on the point) is stored but never public.
export function publicTelegramUsername(point: PointTelegramState, now: Date): string | null {
  if (!point.telegramUsername || !point.telegramVerifiedAt || !point.telegramCheckedAt) return null;
  if (!TELEGRAM_USERNAME_PATTERN.test(point.telegramUsername)) return null;
  if (now.getTime() - point.telegramCheckedAt.getTime() > TELEGRAM_CONTACT_FRESH_MS) return null;
  return point.telegramUsername;
}

export function projectPointPublicContacts(
  point: { phoneE164: string | null; whatsappPhoneE164: string | null } & PointTelegramState,
  verified: Set<string> | undefined,
  now: Date = new Date(),
): { contacts?: PointPublicContacts } {
  const contacts: PointPublicContacts = {};
  if (point.phoneE164 && verified?.has(point.phoneE164)) contacts.phoneE164 = point.phoneE164;
  if (point.whatsappPhoneE164 && verified?.has(point.whatsappPhoneE164)) contacts.whatsappPhoneE164 = point.whatsappPhoneE164;
  const telegramUsername = publicTelegramUsername(point, now);
  if (telegramUsername) contacts.telegramUsername = telegramUsername;
  return Object.keys(contacts).length > 0 ? { contacts } : {};
}
