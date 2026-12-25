import { getDatabase, type Database } from '../../../db/client';
import type { Locale } from '../../../i18n/config';
import { digestOpaqueLinkToken, generateOpaqueLinkToken } from '../../identity/crypto/otp-envelope';
import { readOtpDeliveryConfig, type OtpDeliveryEnvironment } from '../../identity/delivery/otp-delivery.config';
import { getTelegramChat, sendTelegramBotMessage, type TelegramBotApiConfig } from '../../identity/delivery/telegram-bot-api';
import { TELEGRAM_CONTACT_START_PREFIX } from '../../identity/delivery/telegram-webhook-schema';
import { systemIdentityClock, type IdentityClock } from '../../identity/time/identity-clock';
import { TELEGRAM_USERNAME_PATTERN } from '../../locations/details/telegram-username';
import { findSellerByOwner } from '../infrastructure/sellers.repository';
import { formatTelegramContactLinkedMessage, formatTelegramContactLinkExpiredMessage } from './telegram-contact-bot-messages';
import { TelegramContactError, type TelegramContactCheck, type TelegramContactLinkView, type TelegramContactView } from './telegram-contact.contract';
import {
  claimBackgroundTelegramContactRefresh,
  consumeTelegramContactLinkToken,
  createTelegramContactLinkToken,
  deleteSellerTelegramContact,
  findSellerTelegramContact,
  LINK_TOKEN_TTL_MS,
  recordCheckAttempt,
  recordCheckedUsername,
  upsertSellerTelegramContact,
  type StoredTelegramContact,
} from './telegram-contact.repository';

// seller-tg-contact (D-3 = A): a cabinet open re-checks a username older than 24 h; any check at most once a minute.
export const TELEGRAM_CONTACT_RECHECK_MS = 24 * 60 * 60_000;
export const TELEGRAM_CONTACT_MIN_CHECK_INTERVAL_MS = 60_000;

export type TelegramContactBot = TelegramBotApiConfig & { botUsername: string };

export type TelegramContactDependencies = {
  database?: Database;
  clock?: IdentityClock;
  // undefined: read from the environment; null: the bot is not configured.
  bot?: TelegramContactBot | null;
  env?: OtpDeliveryEnvironment;
};

// §4.1: the contact link works only when the KAIDA bot is configured (the same config as the Telegram login, P2).
export function resolveTelegramContactBot(env: OtpDeliveryEnvironment = process.env): TelegramContactBot | null {
  const config = readOtpDeliveryConfig(env);
  if (!config.ok || config.mode !== 'telegram') return null;
  return { botToken: config.botToken, botUsername: config.botUsername, apiBaseUrl: config.apiBaseUrl };
}

// A username as Telegram reports it (any case) → KAIDA's normalized form, or null when absent or not a valid username.
export function usernameFromTelegram(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim().replace(/^@/, '').toLowerCase();
  return TELEGRAM_USERNAME_PATTERN.test(candidate) ? candidate : null;
}

function context(dependencies: TelegramContactDependencies) {
  return {
    database: dependencies.database ?? getDatabase(),
    clock: dependencies.clock ?? systemIdentityClock,
    bot: dependencies.bot === undefined ? resolveTelegramContactBot(dependencies.env) : dependencies.bot,
  };
}

async function requireSellerId(database: Database, ownerUserId: string): Promise<string> {
  const seller = await findSellerByOwner(database, ownerUserId);
  if (!seller) throw new TelegramContactError('SELLER_REQUIRED');
  return seller.id;
}

function toView(contact: StoredTelegramContact | null, botAvailable: boolean, lastCheck?: TelegramContactCheck): TelegramContactView {
  return {
    status: contact ? 'linked' : 'none',
    username: contact?.telegramUsername ?? null,
    checkedAt: contact ? contact.usernameCheckedAt.toISOString() : null,
    botAvailable,
    ...(lastCheck ? { lastCheck } : {}),
  };
}

// §4.1 step 2: a single-use link to the bot, `pc_` + 43 base64url characters (≤ 64, Telegram's `start` limit).
export async function createTelegramContactLink(
  ownerUserId: string,
  options: { locale: Locale } & TelegramContactDependencies,
): Promise<TelegramContactLinkView> {
  const { database, clock, bot } = context(options);
  const sellerId = await requireSellerId(database, ownerUserId);
  if (!bot) throw new TelegramContactError('TELEGRAM_CONTACT_UNAVAILABLE');
  const now = clock();
  const rawToken = `${TELEGRAM_CONTACT_START_PREFIX}${generateOpaqueLinkToken()}`;
  const created = await createTelegramContactLinkToken(database, {
    sellerId,
    tokenDigest: digestOpaqueLinkToken(rawToken),
    locale: options.locale,
    now,
  });
  if (!created) throw new TelegramContactError('TELEGRAM_CONTACT_RATE_LIMITED');
  return {
    botUrl: `https://t.me/${bot.botUsername}?start=${rawToken}`,
    expiresAt: new Date(now.getTime() + LINK_TOKEN_TTL_MS).toISOString(),
  };
}

// §4.4: one getChat by the stable id, applied in one transaction to the contact and every point that shows it.
async function checkUsername(database: Database, bot: TelegramContactBot, contact: StoredTelegramContact, now: Date): Promise<TelegramContactCheck> {
  const result = await getTelegramChat(bot, contact.telegramUserId);
  if (!result.ok && result.reason === 'unavailable') {
    await recordCheckAttempt(database, contact.sellerId, now);
    return 'unavailable';
  }
  const username = result.ok ? usernameFromTelegram(result.username) : null;
  await database.transaction(async (tx) => {
    await recordCheckedUsername(tx, { sellerId: contact.sellerId }, username, now);
  });
  if (!result.ok) return 'not_found';
  return username === null ? 'no_username' : 'ok';
}

// GET: the status; D-3 = A — opening the cabinet re-checks a username last checked more than 24 h ago.
export async function readTelegramContact(ownerUserId: string, dependencies: TelegramContactDependencies = {}): Promise<TelegramContactView> {
  const { database, clock, bot } = context(dependencies);
  const sellerId = await requireSellerId(database, ownerUserId);
  const contact = await findSellerTelegramContact(database, sellerId);
  const now = clock();
  if (!contact || !bot) return toView(contact, Boolean(bot));
  const stale = now.getTime() - contact.usernameCheckedAt.getTime() > TELEGRAM_CONTACT_RECHECK_MS;
  const recentlyTried = now.getTime() - contact.updatedAt.getTime() < TELEGRAM_CONTACT_MIN_CHECK_INTERVAL_MS;
  if (!stale || recentlyTried) return toView(contact, true);
  const lastCheck = await checkUsername(database, bot, contact, now);
  return toView(await findSellerTelegramContact(database, sellerId), true, lastCheck);
}

// «Обновить сейчас»: at most once a minute; a Bot API failure is a 503 and changes nothing.
export async function refreshTelegramContact(ownerUserId: string, dependencies: TelegramContactDependencies = {}): Promise<TelegramContactView> {
  const { database, clock, bot } = context(dependencies);
  const sellerId = await requireSellerId(database, ownerUserId);
  if (!bot) throw new TelegramContactError('TELEGRAM_CONTACT_UNAVAILABLE');
  const contact = await findSellerTelegramContact(database, sellerId);
  if (!contact) throw new TelegramContactError('TELEGRAM_NOT_LINKED');
  const now = clock();
  if (now.getTime() - contact.updatedAt.getTime() < TELEGRAM_CONTACT_MIN_CHECK_INTERVAL_MS) {
    throw new TelegramContactError('TELEGRAM_CONTACT_RATE_LIMITED');
  }
  const lastCheck = await checkUsername(database, bot, contact, now);
  if (lastCheck === 'unavailable') throw new TelegramContactError('TELEGRAM_CHECK_UNAVAILABLE');
  return toView(await findSellerTelegramContact(database, sellerId), true, lastCheck);
}

// §4.3
export async function disconnectTelegramContact(ownerUserId: string, dependencies: TelegramContactDependencies = {}): Promise<TelegramContactView> {
  const { database, clock, bot } = context(dependencies);
  const sellerId = await requireSellerId(database, ownerUserId);
  await database.transaction((tx) => deleteSellerTelegramContact(tx, sellerId, clock()));
  return toView(null, Boolean(bot));
}

// Webhook §4.1 step 3: `/start pc_<token>` from a private chat links the sender's stable id to the token's Seller.
// No phone number is requested: the proof is the Start pressed from the account that opened the single-use link.
export async function handleTelegramContactStart(
  input: { token: string; telegramUserId: number; telegramChatId: number; username: string | null },
  dependencies: { telegramConfig: TelegramBotApiConfig; database?: Database; clock?: IdentityClock },
): Promise<void> {
  const database = dependencies.database ?? getDatabase();
  const now = (dependencies.clock ?? systemIdentityClock)();
  const username = usernameFromTelegram(input.username);
  const result = await database.transaction(async (tx) => {
    const consumed = await consumeTelegramContactLinkToken(tx, digestOpaqueLinkToken(input.token), now);
    if (!consumed.ok) return consumed;
    await upsertSellerTelegramContact(tx, { sellerId: consumed.sellerId, telegramUserId: input.telegramUserId, username, now });
    return consumed;
  });
  await sendTelegramBotMessage(dependencies.telegramConfig, {
    chat_id: input.telegramChatId,
    text: result.ok ? formatTelegramContactLinkedMessage(result.locale, username) : formatTelegramContactLinkExpiredMessage(result.locale),
    reply_markup: { remove_keyboard: true },
  });
}

// D-3 = A: any private message of a linked Seller to the bot refreshes the username snapshot (no extra Bot API call).
export async function recordTelegramContactSighting(
  input: { telegramUserId: number; username: string | null },
  dependencies: { database?: Database; clock?: IdentityClock } = {},
): Promise<void> {
  const database = dependencies.database ?? getDatabase();
  const now = (dependencies.clock ?? systemIdentityClock)();
  await database.transaction(async (tx) => {
    await recordCheckedUsername(tx, { telegramUserId: input.telegramUserId }, usernameFromTelegram(input.username), now);
  });
}

// PH5 §2.3: non-blocking background freshness refresh triggered on GET /api/seller/me via Next.js after().
// Makes 0 DB/network calls when Telegram bot delivery is not configured, deduplicates concurrent cabinet loads
// via atomic UPDATE ... RETURNING, and swallows Bot API failures so the seller cabinet response is never affected.
export async function scheduleBackgroundTelegramContactRefresh(
  sellerId: string,
  dependencies: TelegramContactDependencies = {},
): Promise<void> {
  const bot = dependencies.bot === undefined ? resolveTelegramContactBot(dependencies.env) : dependencies.bot;
  if (!bot) return;
  try {
    const database = dependencies.database ?? getDatabase();
    const now = (dependencies.clock ?? systemIdentityClock)();
    const claimed = await claimBackgroundTelegramContactRefresh(database, {
      sellerId,
      now,
      staleBefore: new Date(now.getTime() - TELEGRAM_CONTACT_RECHECK_MS),
      minIntervalBefore: new Date(now.getTime() - TELEGRAM_CONTACT_MIN_CHECK_INTERVAL_MS),
    });
    if (!claimed) return;
    await checkUsername(database, bot, claimed, now);
  } catch {
    console.error('Background Telegram contact refresh failed');
  }
}
