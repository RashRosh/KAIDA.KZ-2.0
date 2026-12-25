import { and, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import type { Locale } from '../../../i18n/config';
import { locations } from '../../locations/db/locations.table';
import { sellerTelegramContacts, telegramContactLinkTokens } from '../db/seller-telegram-contacts.table';

export type TelegramContactDb = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>;

export type StoredTelegramContact = {
  sellerId: string;
  telegramUserId: number;
  telegramUsername: string | null;
  linkedAt: Date;
  usernameCheckedAt: Date;
  updatedAt: Date;
};

export const LINK_TOKEN_TTL_MS = 15 * 60_000;
const LINK_RATE_WINDOW_MS = 10 * 60_000;
export const LINK_RATE_LIMIT = 5;
const PURGE_AFTER_EXPIRY_MS = 60 * 60_000;

export async function findSellerTelegramContact(database: Pick<Database, 'select'>, sellerId: string): Promise<StoredTelegramContact | null> {
  const [row] = await database.select().from(sellerTelegramContacts).where(eq(sellerTelegramContacts.sellerId, sellerId)).limit(1);
  return row ?? null;
}

// A new single-use link: ≥ 5 links in 10 minutes is refused, an earlier unused link is retired, expired tokens older than
// an hour are purged (as in P2). Returns false when the rate limit is reached.
export async function createTelegramContactLinkToken(database: Database, input: {
  sellerId: string;
  tokenDigest: string;
  locale: Locale;
  now: Date;
}): Promise<boolean> {
  return database.transaction(async (tx) => {
    // One link at a time per Seller: serialize concurrent requests on the seller row.
    await tx.execute(sql`SELECT 1 FROM sellers WHERE id = ${input.sellerId} FOR UPDATE`);
    const [recent] = await tx.select({ n: sql<number>`count(*)::int` }).from(telegramContactLinkTokens).where(and(
      eq(telegramContactLinkTokens.sellerId, input.sellerId),
      gt(telegramContactLinkTokens.createdAt, new Date(input.now.getTime() - LINK_RATE_WINDOW_MS)),
    ));
    if ((recent?.n ?? 0) >= LINK_RATE_LIMIT) return false;
    await tx.delete(telegramContactLinkTokens).where(lt(telegramContactLinkTokens.expiresAt, new Date(input.now.getTime() - PURGE_AFTER_EXPIRY_MS)));
    await tx.update(telegramContactLinkTokens).set({ consumedAt: input.now }).where(and(
      eq(telegramContactLinkTokens.sellerId, input.sellerId),
      isNull(telegramContactLinkTokens.consumedAt),
    ));
    await tx.insert(telegramContactLinkTokens).values({
      tokenDigest: input.tokenDigest,
      sellerId: input.sellerId,
      locale: input.locale,
      createdAt: input.now,
      expiresAt: new Date(input.now.getTime() + LINK_TOKEN_TTL_MS),
    });
    return true;
  });
}

export async function findActiveLinkTokenExpiry(database: Pick<Database, 'select'>, sellerId: string, now: Date): Promise<Date | null> {
  const [row] = await database.select({ expiresAt: telegramContactLinkTokens.expiresAt }).from(telegramContactLinkTokens).where(and(
    eq(telegramContactLinkTokens.sellerId, sellerId),
    isNull(telegramContactLinkTokens.consumedAt),
    gt(telegramContactLinkTokens.expiresAt, now),
  )).limit(1);
  return row?.expiresAt ?? null;
}

// Single use: the first valid Start consumes the token atomically; anything else returns the token's locale (if known).
export async function consumeTelegramContactLinkToken(tx: TelegramContactDb, tokenDigest: string, now: Date):
  Promise<{ ok: true; sellerId: string; locale: Locale } | { ok: false; locale: Locale }> {
  const [consumed] = await tx.update(telegramContactLinkTokens).set({ consumedAt: now }).where(and(
    eq(telegramContactLinkTokens.tokenDigest, tokenDigest),
    isNull(telegramContactLinkTokens.consumedAt),
    gt(telegramContactLinkTokens.expiresAt, now),
  )).returning({ sellerId: telegramContactLinkTokens.sellerId, locale: telegramContactLinkTokens.locale });
  if (consumed) return { ok: true, sellerId: consumed.sellerId, locale: consumed.locale === 'kk' ? 'kk' : 'ru' };
  const [known] = await tx.select({ locale: telegramContactLinkTokens.locale }).from(telegramContactLinkTokens)
    .where(eq(telegramContactLinkTokens.tokenDigest, tokenDigest)).limit(1);
  return { ok: false, locale: known?.locale === 'kk' ? 'kk' : 'ru' };
}

export async function upsertSellerTelegramContact(tx: TelegramContactDb, input: {
  sellerId: string;
  telegramUserId: number;
  username: string | null;
  now: Date;
}): Promise<void> {
  await tx.insert(sellerTelegramContacts).values({
    sellerId: input.sellerId,
    telegramUserId: input.telegramUserId,
    telegramUsername: input.username,
    linkedAt: input.now,
    usernameCheckedAt: input.now,
    updatedAt: input.now,
  }).onConflictDoUpdate({
    target: sellerTelegramContacts.sellerId,
    set: {
      telegramUserId: input.telegramUserId,
      telegramUsername: input.username,
      linkedAt: input.now,
      usernameCheckedAt: input.now,
      updatedAt: input.now,
    },
  });
  await fanOutTelegramUsername(tx, [input.sellerId], input.username);
}

// D-2 = A: the username snapshot of every point that shows the Seller's Telegram follows the linked account.
export async function fanOutTelegramUsername(tx: TelegramContactDb, sellerIds: string[], username: string | null): Promise<void> {
  if (sellerIds.length === 0) return;
  await tx.update(locations).set({ telegramUsername: username }).where(and(
    inArray(locations.sellerId, sellerIds),
    isNotNull(locations.telegramVerifiedAt),
  ));
}

// The result of a successful check (getChat or an incoming message) for the given contacts.
export async function recordCheckedUsername(tx: TelegramContactDb, where: { sellerId: string } | { telegramUserId: number }, username: string | null, now: Date): Promise<string[]> {
  const rows = await tx.update(sellerTelegramContacts)
    .set({ telegramUsername: username, usernameCheckedAt: now, updatedAt: now })
    .where('sellerId' in where ? eq(sellerTelegramContacts.sellerId, where.sellerId) : eq(sellerTelegramContacts.telegramUserId, where.telegramUserId))
    .returning({ sellerId: sellerTelegramContacts.sellerId });
  const sellerIds = rows.map((row) => row.sellerId);
  await fanOutTelegramUsername(tx, sellerIds, username);
  return sellerIds;
}

// A check that could not be made: nothing changes except the time of the attempt (the 1-per-minute guard).
export async function recordCheckAttempt(database: Pick<Database, 'update'>, sellerId: string, now: Date): Promise<void> {
  await database.update(sellerTelegramContacts).set({ updatedAt: now }).where(eq(sellerTelegramContacts.sellerId, sellerId));
}

// PH5 §2.3: atomically claims a background refresh slot for a stale (>24h) contact not checked within the last minute.
export async function claimBackgroundTelegramContactRefresh(
  database: Pick<Database, 'update'>,
  input: { sellerId: string; now: Date; staleBefore: Date; minIntervalBefore: Date },
): Promise<StoredTelegramContact | null> {
  const [claimed] = await database.update(sellerTelegramContacts)
    .set({ updatedAt: input.now })
    .where(and(
      eq(sellerTelegramContacts.sellerId, input.sellerId),
      lt(sellerTelegramContacts.usernameCheckedAt, input.staleBefore),
      lt(sellerTelegramContacts.updatedAt, input.minIntervalBefore),
    ))
    .returning();
  return claimed ?? null;
}

// §4.3: removes the link and hides Telegram on every point of the Seller that showed it.
export async function deleteSellerTelegramContact(tx: TelegramContactDb, sellerId: string, now: Date): Promise<void> {
  await tx.delete(sellerTelegramContacts).where(eq(sellerTelegramContacts.sellerId, sellerId));
  await tx.update(telegramContactLinkTokens).set({ consumedAt: now }).where(and(
    eq(telegramContactLinkTokens.sellerId, sellerId),
    isNull(telegramContactLinkTokens.consumedAt),
  ));
  await tx.update(locations).set({ telegramUsername: null, telegramVerifiedAt: null }).where(and(
    eq(locations.sellerId, sellerId),
    isNotNull(locations.telegramVerifiedAt),
  ));
}
