import { sql } from 'drizzle-orm';
import { sellerTelegramContacts } from '../../sellers/db/seller-telegram-contacts.table';
import { locations } from '../db/locations.table';

// seller-tg-contact (D-1 = A): what a buyer reader needs to decide whether a point's Telegram is public — the point's
// username snapshot, its bot-link mark and the last successful check of the Seller's linked account. The stable Telegram
// id is never selected for buyers.
export const pointTelegramSelection = {
  locationTelegramUsername: locations.telegramUsername,
  locationTelegramVerifiedAt: locations.telegramVerifiedAt,
  locationTelegramCheckedAt: sql<Date | null>`(SELECT ${sellerTelegramContacts.usernameCheckedAt} FROM ${sellerTelegramContacts} WHERE ${sellerTelegramContacts.sellerId} = ${locations.sellerId})`
    .mapWith(sellerTelegramContacts.usernameCheckedAt),
};
