import { and, desc, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { getDatabase, type Database } from '../../../db/client';
import type { Locale } from '../../../i18n/config';
import { authOtpChallenges } from '../db/auth-otp-challenges.table';
import { contactVerificationChallenges } from '../db/contact-verification-challenges.table';
import { operatorManualOtpEvents, telegramOtpLinks, telegramOtpLinkTokens } from '../db/telegram-otp.tables';
import type { OtpPurpose } from './otp-delivery';

export interface TelegramOtpLinkRow {
  phoneE164: string;
  telegramUserId: number;
  telegramChatId: number;
}

export interface TelegramOtpLinkTokenRow {
  tokenDigest: string;
  purpose: OtpPurpose;
  challengeId: string;
  phoneE164: string;
  codeEncrypted: string | null;
  pendingTelegramUserId: number | null;
  locale: Locale;
  createdAt: Date;
  expiresAt: Date;
  deliveredAt: Date | null;
  operatorRevealedAt: Date | null;
}

export async function findTelegramOtpLink(
  db: Pick<Database, 'select'>,
  phoneE164: string,
): Promise<TelegramOtpLinkRow | null> {
  const [row] = await db.select({
    phoneE164: telegramOtpLinks.phoneE164,
    telegramUserId: telegramOtpLinks.telegramUserId,
    telegramChatId: telegramOtpLinks.telegramChatId,
  }).from(telegramOtpLinks).where(eq(telegramOtpLinks.phoneE164, phoneE164)).limit(1);
  return row ?? null;
}

export async function deleteTelegramOtpLink(
  db: Pick<Database, 'delete'>,
  phoneE164: string,
): Promise<void> {
  await db.delete(telegramOtpLinks).where(eq(telegramOtpLinks.phoneE164, phoneE164));
}

export async function createTelegramOtpLinkToken(
  db: Database,
  input: {
    tokenDigest: string;
    purpose: OtpPurpose;
    challengeId: string;
    phoneE164: string;
    codeEncrypted: string;
    locale: Locale;
    createdAt: Date;
    expiresAt: Date;
  },
): Promise<void> {
  const purgeBefore = new Date(input.createdAt.getTime() - 3_600_000);
  await db.transaction(async (tx) => {
    // Purge stale expired link tokens and wipe any earlier encrypted OTP for the same phone & purpose.
    await tx.delete(telegramOtpLinkTokens).where(lt(telegramOtpLinkTokens.expiresAt, purgeBefore));
    await tx.update(telegramOtpLinkTokens)
      .set({ codeEncrypted: null })
      .where(and(
        eq(telegramOtpLinkTokens.phoneE164, input.phoneE164),
        eq(telegramOtpLinkTokens.purpose, input.purpose),
        sql`${telegramOtpLinkTokens.codeEncrypted} IS NOT NULL`,
      ));
    await tx.insert(telegramOtpLinkTokens).values({
      tokenDigest: input.tokenDigest,
      purpose: input.purpose,
      challengeId: input.challengeId,
      phoneE164: input.phoneE164,
      codeEncrypted: input.codeEncrypted,
      locale: input.locale,
      createdAt: input.createdAt,
      expiresAt: input.expiresAt,
    });
  });
}

export async function wipeEncryptedOtpForChallenge(
  db: Pick<Database, 'update'>,
  challengeId: string,
): Promise<void> {
  await db.update(telegramOtpLinkTokens)
    .set({ codeEncrypted: null })
    .where(and(
      eq(telegramOtpLinkTokens.challengeId, challengeId),
      sql`${telegramOtpLinkTokens.codeEncrypted} IS NOT NULL`,
    ));
}

async function isUnderlyingChallengeActive(
  tx: Pick<Database, 'select'>,
  purpose: OtpPurpose,
  challengeId: string,
  now: Date,
  maxFailures = 5,
): Promise<boolean> {
  if (purpose === 'login') {
    const [row] = await tx.select({ id: authOtpChallenges.id }).from(authOtpChallenges).where(and(
      eq(authOtpChallenges.id, challengeId),
      isNull(authOtpChallenges.consumedAt),
      isNull(authOtpChallenges.supersededAt),
      gt(authOtpChallenges.expiresAt, now),
      lt(authOtpChallenges.failedAttempts, maxFailures),
    )).limit(1);
    return Boolean(row);
  }
  const [row] = await tx.select({ id: contactVerificationChallenges.id }).from(contactVerificationChallenges).where(and(
    eq(contactVerificationChallenges.id, challengeId),
    isNull(contactVerificationChallenges.consumedAt),
    isNull(contactVerificationChallenges.supersededAt),
    gt(contactVerificationChallenges.expiresAt, now),
    lt(contactVerificationChallenges.failedAttempts, maxFailures),
  )).limit(1);
  return Boolean(row);
}

export async function bindPendingTelegramUserToToken(
  db: Database,
  tokenDigest: string,
  telegramUserId: number,
  now: Date,
  maxFailures = 5,
): Promise<{ ok: true; locale: Locale } | { ok: false; locale: Locale }> {
  return db.transaction(async (tx) => {
    const [token] = await tx.select().from(telegramOtpLinkTokens).where(and(
      eq(telegramOtpLinkTokens.tokenDigest, tokenDigest),
      isNull(telegramOtpLinkTokens.deliveredAt),
      isNull(telegramOtpLinkTokens.operatorRevealedAt),
      gt(telegramOtpLinkTokens.expiresAt, now),
      sql`${telegramOtpLinkTokens.codeEncrypted} IS NOT NULL`,
    )).limit(1);
    if (!token) return { ok: false, locale: 'ru' };
    const locale = token.locale === 'kk' ? 'kk' : 'ru';
    const purpose = token.purpose === 'point_contact' ? 'point_contact' : 'login';
    if (!await isUnderlyingChallengeActive(tx, purpose, token.challengeId, now, maxFailures)) {
      await tx.update(telegramOtpLinkTokens).set({ codeEncrypted: null }).where(eq(telegramOtpLinkTokens.tokenDigest, tokenDigest));
      return { ok: false, locale };
    }
    await tx.update(telegramOtpLinkTokens)
      .set({ pendingTelegramUserId: telegramUserId })
      .where(eq(telegramOtpLinkTokens.tokenDigest, tokenDigest));
    return { ok: true, locale };
  });
}

export async function findActivePendingTokenForTelegramUser(
  db: Pick<Database, 'select'>,
  telegramUserId: number,
  now: Date,
): Promise<TelegramOtpLinkTokenRow | null> {
  const [row] = await db.select().from(telegramOtpLinkTokens).where(and(
    eq(telegramOtpLinkTokens.pendingTelegramUserId, telegramUserId),
    isNull(telegramOtpLinkTokens.deliveredAt),
    isNull(telegramOtpLinkTokens.operatorRevealedAt),
    gt(telegramOtpLinkTokens.expiresAt, now),
    sql`${telegramOtpLinkTokens.codeEncrypted} IS NOT NULL`,
  )).orderBy(desc(telegramOtpLinkTokens.createdAt)).limit(1);
  if (!row) return null;
  return {
    ...row,
    purpose: row.purpose === 'point_contact' ? 'point_contact' : 'login',
    locale: row.locale === 'kk' ? 'kk' : 'ru',
  };
}

export type ClaimTokenForTelegramDeliveryResult =
  | {
      status: 'claimed';
      purpose: OtpPurpose;
      challengeId: string;
      phoneE164: string;
      codeEncrypted: string;
      locale: Locale;
    }
  | { status: 'phone_mismatch'; locale: Locale }
  | { status: 'not_found'; locale: Locale };

export async function claimTokenForTelegramDelivery(
  db: Database,
  input: {
    telegramUserId: number;
    telegramChatId: number;
    contactPhoneE164: string;
    now: Date;
    maxFailures?: number;
  },
): Promise<ClaimTokenForTelegramDeliveryResult> {
  return db.transaction(async (tx) => {
    const [candidate] = await tx.select().from(telegramOtpLinkTokens).where(and(
      eq(telegramOtpLinkTokens.pendingTelegramUserId, input.telegramUserId),
      isNull(telegramOtpLinkTokens.deliveredAt),
      isNull(telegramOtpLinkTokens.operatorRevealedAt),
      gt(telegramOtpLinkTokens.expiresAt, input.now),
      sql`${telegramOtpLinkTokens.codeEncrypted} IS NOT NULL`,
    )).orderBy(desc(telegramOtpLinkTokens.createdAt)).limit(1);

    if (!candidate) return { status: 'not_found', locale: 'ru' };
    const locale: Locale = candidate.locale === 'kk' ? 'kk' : 'ru';
    const purpose: OtpPurpose = candidate.purpose === 'point_contact' ? 'point_contact' : 'login';

    if (candidate.phoneE164 !== input.contactPhoneE164) {
      return { status: 'phone_mismatch', locale };
    }

    if (!await isUnderlyingChallengeActive(tx, purpose, candidate.challengeId, input.now, input.maxFailures)) {
      await tx.update(telegramOtpLinkTokens)
        .set({ codeEncrypted: null })
        .where(eq(telegramOtpLinkTokens.tokenDigest, candidate.tokenDigest));
      return { status: 'not_found', locale };
    }

    // Atomic single-winner claim: races against concurrent webhook or operator manual reveal.
    const claimedRows = await tx.execute<{ code_encrypted: string }>(sql`
      WITH target AS (
        SELECT token_digest, code_encrypted
        FROM telegram_otp_link_tokens
        WHERE token_digest = ${candidate.tokenDigest}
          AND delivered_at IS NULL
          AND operator_revealed_at IS NULL
          AND expires_at > ${input.now}
          AND code_encrypted IS NOT NULL
        FOR UPDATE
      )
      UPDATE telegram_otp_link_tokens t
      SET delivered_at = ${input.now}, code_encrypted = NULL
      FROM target
      WHERE t.token_digest = target.token_digest
      RETURNING target.code_encrypted
    `);
    const claimed = claimedRows.rows[0];
    if (!claimed?.code_encrypted) return { status: 'not_found', locale };

    // Upsert confirmed link (clear any prior phone bound to this telegram_user_id first to satisfy UNIQUE).
    await tx.delete(telegramOtpLinks).where(and(
      eq(telegramOtpLinks.telegramUserId, input.telegramUserId),
      ne(telegramOtpLinks.phoneE164, candidate.phoneE164),
    ));
    await tx.insert(telegramOtpLinks).values({
      phoneE164: candidate.phoneE164,
      telegramUserId: input.telegramUserId,
      telegramChatId: input.telegramChatId,
      linkedAt: input.now,
      updatedAt: input.now,
    }).onConflictDoUpdate({
      target: telegramOtpLinks.phoneE164,
      set: {
        telegramUserId: input.telegramUserId,
        telegramChatId: input.telegramChatId,
        updatedAt: input.now,
      },
    });

    return {
      status: 'claimed',
      purpose,
      challengeId: candidate.challengeId,
      phoneE164: candidate.phoneE164,
      codeEncrypted: claimed.code_encrypted,
      locale,
    };
  });
}

export async function findLatestActiveTokenForPhone(
  db: Pick<Database, 'select'>,
  phoneE164: string,
  now: Date,
): Promise<TelegramOtpLinkTokenRow | null> {
  const [row] = await db.select().from(telegramOtpLinkTokens).where(and(
    eq(telegramOtpLinkTokens.phoneE164, phoneE164),
    isNull(telegramOtpLinkTokens.deliveredAt),
    isNull(telegramOtpLinkTokens.operatorRevealedAt),
    gt(telegramOtpLinkTokens.expiresAt, now),
    sql`${telegramOtpLinkTokens.codeEncrypted} IS NOT NULL`,
  )).orderBy(desc(telegramOtpLinkTokens.createdAt)).limit(1);
  if (!row) return null;
  return {
    ...row,
    purpose: row.purpose === 'point_contact' ? 'point_contact' : 'login',
    locale: row.locale === 'kk' ? 'kk' : 'ru',
  };
}

export async function claimTokenForOperatorManualOtp(
  db: Database,
  input: {
    tokenDigest: string;
    operatorUserId: string;
    targetPhoneE164: string;
    purpose: OtpPurpose;
    challengeId: string;
    reason: string;
    now: Date;
    maxFailures?: number;
    decrypt: (codeEncrypted: string) => string;
  },
): Promise<{ code: string; expiresAt: Date } | null> {
  return db.transaction(async (tx) => {
    if (!await isUnderlyingChallengeActive(tx, input.purpose, input.challengeId, input.now, input.maxFailures)) {
      await tx.update(telegramOtpLinkTokens)
        .set({ codeEncrypted: null })
        .where(eq(telegramOtpLinkTokens.tokenDigest, input.tokenDigest));
      return null;
    }

    const claimedRows = await tx.execute<{ code_encrypted: string; expires_at: Date }>(sql`
      WITH target AS (
        SELECT token_digest, code_encrypted, expires_at
        FROM telegram_otp_link_tokens
        WHERE token_digest = ${input.tokenDigest}
          AND delivered_at IS NULL
          AND operator_revealed_at IS NULL
          AND expires_at > ${input.now}
          AND code_encrypted IS NOT NULL
        FOR UPDATE
      )
      UPDATE telegram_otp_link_tokens t
      SET operator_revealed_at = ${input.now}, code_encrypted = NULL
      FROM target
      WHERE t.token_digest = target.token_digest
      RETURNING target.code_encrypted, target.expires_at
    `);
    const claimed = claimedRows.rows[0];
    if (!claimed?.code_encrypted) return null;

    const code = input.decrypt(claimed.code_encrypted);
    await tx.insert(operatorManualOtpEvents).values({
      operatorUserId: input.operatorUserId,
      targetPhoneE164: input.targetPhoneE164,
      purpose: input.purpose,
      challengeId: input.challengeId,
      reason: input.reason,
      createdAt: input.now,
    });

    return { code, expiresAt: new Date(claimed.expires_at) };
  });
}

export async function listRecentOperatorManualOtpEvents(
  db: Pick<Database, 'select'> = getDatabase(),
  limit = 20,
) {
  return db.select({
    id: operatorManualOtpEvents.id,
    targetPhoneE164: operatorManualOtpEvents.targetPhoneE164,
    purpose: operatorManualOtpEvents.purpose,
    reason: operatorManualOtpEvents.reason,
    createdAt: operatorManualOtpEvents.createdAt,
  }).from(operatorManualOtpEvents).orderBy(desc(operatorManualOtpEvents.createdAt)).limit(limit);
}
