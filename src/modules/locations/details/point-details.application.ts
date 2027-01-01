import type { Locale } from '../../../i18n/config';
import { getDatabase, type Database } from '../../../db/client';
import { requestContactVerification, tryConsumeContactVerification } from '../../identity/application/contact-verification';
import type { OtpChannel, OtpDelivery, OtpDeliveryReceipt } from '../../identity/delivery/otp-delivery';
import { resolveOtpDelivery } from '../../identity/delivery/otp-delivery.config';
import { InvalidPhoneError, normalizeKzPhone } from '../../identity/phone/normalize-phone';
import type { IdentityClock } from '../../identity/time/identity-clock';
import { systemIdentityClock } from '../../identity/time/identity-clock';
import { findSellerByOwner } from '../../sellers/infrastructure/sellers.repository';
import { LocationNotFoundError, SellerRequiredError } from '../application/location-errors';
import {
  InvalidPointPhoneError,
  PointContactNotOnPointError,
  type PointDetailsInput,
  type PointDetailsView,
} from './point-details.contract';
import {
  type PointDetailsDb,
  findOwnerLoginPhone,
  isNumberOnSellerPoint,
  listPointDetails,
  recordVerifiedPhone,
  updatePointDetails,
} from './point-details.repository';
import { sql, type SQL } from 'drizzle-orm';
import { locations } from '../db/locations.table';
import { findSellerTelegramContact } from '../../sellers/telegram-contact/telegram-contact.repository';
import { TelegramContactError } from '../../sellers/telegram-contact/telegram-contact.contract';

function normalize(value: string | null, field: 'phone' | 'whatsapp'): string | null {
  if (value === null || value === '') return null;
  try {
    return normalizeKzPhone(value);
  } catch (error) {
    if (error instanceof InvalidPhoneError) throw new InvalidPointPhoneError(field);
    throw error;
  }
}

async function requireSeller(database: Database, ownerUserId: string) {
  const seller = await findSellerByOwner(database, ownerUserId);
  if (!seller) throw new SellerRequiredError();
  return seller;
}

export async function listOwnedPointDetails(ownerUserId: string, dependencies: { database?: Database } = {}): Promise<PointDetailsView[]> {
  const database = dependencies.database ?? getDatabase();
  const seller = await requireSeller(database, ownerUserId);
  return listPointDetails(database, seller.id);
}

// Replaces contacts and hours of one point; never touches another point. A changed number is verified only if the
// Seller has already proved it (it then needs no new code).
export async function replaceOwnedPointDetails(
  ownerUserId: string,
  locationId: string,
  input: PointDetailsInput,
  dependencies: { database?: Database; clock?: IdentityClock } = {},
): Promise<PointDetailsView> {
  const database = dependencies.database ?? getDatabase();
  const seller = await findSellerByOwner(database, ownerUserId);
  if (!seller) throw new LocationNotFoundError();
  return database.transaction((tx) => savePointDetailsInTransaction(tx, seller.id, locationId, input, {
    clock: dependencies.clock, legacyWhatsappProof: true,
  }));
}

// The caller has established ownership and opened the transaction. Combined saves
// persist login proof only for an explicit phone, never from WhatsApp alone.
export async function savePointDetailsInTransaction(
  tx: PointDetailsDb, sellerId: string, locationId: string, input: PointDetailsInput,
  options: { clock?: IdentityClock; legacyWhatsappProof?: boolean } = {},
): Promise<PointDetailsView> {
  const phoneE164 = normalize(input.phone, 'phone');
  const whatsappPhoneE164 = normalize(input.whatsapp, 'whatsapp');
  // seller-tg-contact (D-1 = A): Telegram is never typed in; only null (clear) or the bot-linked toggle is accepted.
  if (typeof input.telegram === 'string' && input.telegram.trim() !== '') throw new TelegramContactError('TELEGRAM_BOT_REQUIRED');
  const clock = options.clock ?? systemIdentityClock;
  // Omitted keeps the point's current Telegram choice.
  let telegram: { telegramUsername?: string | null; telegramVerifiedAt?: Date | null | SQL } = {};
  if (input.telegramLinked === true) {
    const contact = await findSellerTelegramContact(tx, sellerId);
    if (!contact) throw new TelegramContactError('TELEGRAM_NOT_LINKED');
    telegram = { telegramUsername: contact.telegramUsername, telegramVerifiedAt: sql`COALESCE(${locations.telegramVerifiedAt}, ${clock()})` };
  } else if (input.telegramLinked === false || input.telegram !== undefined) {
    telegram = { telegramUsername: null, telegramVerifiedAt: null };
  }
  const view = await updatePointDetails(tx, sellerId, locationId, { phoneE164, whatsappPhoneE164, ...telegram, openingHours: input.openingHours });
  if (!view) throw new LocationNotFoundError();
  const login = await findOwnerLoginPhone(tx, sellerId);
  if (login && (phoneE164 === login || (options.legacyWhatsappProof && whatsappPhoneE164 === login))) {
    await recordVerifiedPhone(tx, sellerId, login, clock());
  }
  return view;
}

export async function requestPointContactCode(
  ownerUserId: string,
  rawPhone: string,
  dependencies: {
    database?: Database;
    delivery?: OtpDelivery<OtpDeliveryReceipt>;
    clock?: IdentityClock;
    locale?: Locale;
    channel?: OtpChannel;
  } = {},
) {
  const database = dependencies.database ?? getDatabase();
  const phoneE164 = normalize(rawPhone, 'phone')!;
  const seller = await requireSeller(database, ownerUserId);
  // Codes go only to numbers the Seller has put on a point, never to arbitrary numbers.
  if (!await isNumberOnSellerPoint(database, seller.id, phoneE164)) throw new PointContactNotOnPointError();
  const result = await requestContactVerification(ownerUserId, phoneE164, {
    delivery: dependencies.delivery ?? resolveOtpDelivery({ database, clock: dependencies.clock, channel: dependencies.channel }),
    database,
    clock: dependencies.clock,
    locale: dependencies.locale,
  });
  return { ...result, phoneE164 };
}

export async function confirmPointContactCode(
  ownerUserId: string,
  input: { challengeId: string; code: string },
  dependencies: { database?: Database; clock?: IdentityClock } = {},
): Promise<{ phoneE164: string; points: PointDetailsView[] }> {
  const database = dependencies.database ?? getDatabase();
  const seller = await requireSeller(database, ownerUserId);
  const clock = dependencies.clock ?? systemIdentityClock;
  const outcome = await database.transaction(async (tx) => {
    const result = await tryConsumeContactVerification(tx, ownerUserId, input, { clock });
    if (!result.ok) return result;
    await recordVerifiedPhone(tx, seller.id, result.phoneE164, clock());
    return result;
  });
  if (!outcome.ok) throw outcome.error;
  return { phoneE164: outcome.phoneE164, points: await listPointDetails(database, seller.id) };
}
