import { createHash, randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Locale } from '../../../i18n/config';
import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { AuthError } from '../contracts/auth.contract';
import { otpPolicy, requestRetryAfterSeconds } from './otp-policy';
import { loadIdentityConfig, type IdentityConfig } from '../config/identity.config';
import { createOtpDigest, generateOtp, verifyOtpDigest } from '../crypto/otp';
import { contactVerificationChallenges } from '../db/contact-verification-challenges.table';
import type { OtpDelivery } from '../delivery/otp-delivery';
import { wipeEncryptedOtpForChallenge } from '../delivery/telegram-otp.repository';
import { systemIdentityClock, type IdentityClock } from '../time/identity-clock';

function contactAdvisoryLockKey(scope: 'owner' | 'phone', value: string): string {
  const digest = createHash('sha256')
    .update(`kaida-contact-otp-lock-v1\0${scope}\0${value}`, 'utf8')
    .digest();
  return digest.readBigInt64BE(0).toString();
}

// OTP with the purpose «contact verification» (point-contacts-hours §2 & PH4 §2.2).
// Same code, TTL, resend cooldown (60s / 5 per 15m), and 5-attempt lockout rules as login.
type Dependencies<Receipt> = {
  delivery: OtpDelivery<Receipt>;
  database?: Database;
  clock?: IdentityClock;
  config?: IdentityConfig;
  generateCode?: () => string;
  locale?: Locale;
};

export async function requestContactVerification<Receipt>(
  ownerUserId: string,
  phoneE164: string,
  dependencies: Dependencies<Receipt>,
): Promise<{ challenge: { id: string; expiresAt: Date }; delivery: Receipt; retryAfterSeconds: number }> {
  const db = dependencies.database ?? getDatabase();
  const clock = dependencies.clock ?? systemIdentityClock;
  const config = dependencies.config ?? loadIdentityConfig();
  const policy = otpPolicy(config);
  const id = randomUUID();
  const code = (dependencies.generateCode ?? generateOtp)();

  const { expiresAt, retryAfterSeconds } = await db.transaction(async (tx) => {
    const lockKeys = [
      contactAdvisoryLockKey('owner', ownerUserId),
      contactAdvisoryLockKey('phone', phoneE164),
    ].sort();
    for (const key of lockKeys) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${key}::bigint)`);
    }

    const now = clock();
    const historyCutoff = new Date(now.getTime() - Math.max(policy.windowSeconds, policy.intervalSeconds) * 1000);
    const [ownerHistory, phoneHistory] = await Promise.all([
      tx.select({ createdAt: contactVerificationChallenges.createdAt })
        .from(contactVerificationChallenges)
        .where(and(
          eq(contactVerificationChallenges.ownerUserId, ownerUserId),
          gt(contactVerificationChallenges.createdAt, historyCutoff),
        )),
      tx.select({ createdAt: contactVerificationChallenges.createdAt })
        .from(contactVerificationChallenges)
        .where(and(
          eq(contactVerificationChallenges.phoneE164, phoneE164),
          gt(contactVerificationChallenges.createdAt, historyCutoff),
        )),
    ]);

    const ownerWait = requestRetryAfterSeconds(ownerHistory.map((row) => row.createdAt), now, policy);
    const phoneWait = requestRetryAfterSeconds(phoneHistory.map((row) => row.createdAt), now, policy);
    const waitSeconds = Math.max(ownerWait, phoneWait);
    if (waitSeconds > 0) {
      throw new AuthError(
        'OTP_REQUEST_THROTTLED',
        429,
        'Подождите перед запросом нового кода.',
        waitSeconds,
        true,
      );
    }

    const nextExpiresAt = new Date(now.getTime() + config.otpTtlSeconds * 1000);
    // A new request replaces the unfinished one for the same owner and number, as login does per phone.
    await tx.update(contactVerificationChallenges).set({ supersededAt: now }).where(and(
      eq(contactVerificationChallenges.ownerUserId, ownerUserId),
      eq(contactVerificationChallenges.phoneE164, phoneE164),
      isNull(contactVerificationChallenges.consumedAt),
      isNull(contactVerificationChallenges.supersededAt),
    ));
    await tx.insert(contactVerificationChallenges).values({
      id,
      ownerUserId,
      phoneE164,
      otpDigest: createOtpDigest(config.otpHmacSecret, id, phoneE164, code),
      createdAt: now,
      expiresAt: nextExpiresAt,
    });

    const nextOwnerWait = requestRetryAfterSeconds([...ownerHistory.map((row) => row.createdAt), now], now, policy);
    const nextPhoneWait = requestRetryAfterSeconds([...phoneHistory.map((row) => row.createdAt), now], now, policy);
    return { expiresAt: nextExpiresAt, retryAfterSeconds: Math.max(nextOwnerWait, nextPhoneWait) };
  });

  const delivery = await dependencies.delivery.deliver({
    challengeId: id,
    phoneE164,
    code,
    expiresAt,
    purpose: 'point_contact',
    locale: dependencies.locale ?? 'ru',
  });
  return { challenge: { id, expiresAt }, delivery, retryAfterSeconds };
}

export type ConsumeContactVerificationOutcome =
  | { ok: true; phoneE164: string }
  | { ok: false; error: AuthError };

/**
 * Attempt-counted contact verification inside a caller transaction.
 * IMPORTANT: Returns `{ ok: false, error }` instead of throwing so the caller commits
 * `failed_attempts + 1` and `wipeEncryptedOtpForChallenge` before throwing `outcome.error`!
 */
export async function tryConsumeContactVerification(
  tx: Pick<Database, 'select' | 'update' | 'execute'>,
  ownerUserId: string,
  input: { challengeId: string; code: string },
  dependencies: { clock?: IdentityClock; config?: IdentityConfig } = {},
): Promise<ConsumeContactVerificationOutcome> {
  const lockKey = contactAdvisoryLockKey('owner', ownerUserId);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockKey}::bigint)`);
  const now = (dependencies.clock ?? systemIdentityClock)();
  const config = dependencies.config ?? loadIdentityConfig();
  const maxFailures = otpPolicy(config).maxFailures;

  const [challenge] = await tx.select().from(contactVerificationChallenges).where(and(
    eq(contactVerificationChallenges.id, input.challengeId),
    eq(contactVerificationChallenges.ownerUserId, ownerUserId),
  )).limit(1);
  if (!challenge) {
    return { ok: false, error: new AuthError('INVALID_OTP_CHALLENGE', 400, 'Код больше недоступен. Запросите новый.') };
  }
  if (challenge.consumedAt || challenge.supersededAt) {
    await wipeEncryptedOtpForChallenge(tx, challenge.id);
    return { ok: false, error: new AuthError('OTP_NOT_ACTIVE', 409, 'Код больше недействителен. Запросите новый.') };
  }
  if (now.getTime() >= challenge.expiresAt.getTime()) {
    await wipeEncryptedOtpForChallenge(tx, challenge.id);
    return { ok: false, error: new AuthError('OTP_EXPIRED', 410, 'Срок действия кода истёк. Запросите новый.') };
  }
  if (challenge.failedAttempts >= maxFailures) {
    await wipeEncryptedOtpForChallenge(tx, challenge.id);
    return { ok: false, error: new AuthError('OTP_ATTEMPTS_EXHAUSTED', 409, 'Попытки исчерпаны. Запросите новый код.') };
  }
  if (!verifyOtpDigest(config.otpHmacSecret, challenge.id, challenge.phoneE164, input.code, challenge.otpDigest)) {
    const failedAttempts = challenge.failedAttempts + 1;
    await tx.update(contactVerificationChallenges)
      .set({ failedAttempts })
      .where(eq(contactVerificationChallenges.id, challenge.id));
    if (failedAttempts >= maxFailures) {
      await wipeEncryptedOtpForChallenge(tx, challenge.id);
    }
    return {
      ok: false,
      error: failedAttempts >= maxFailures
        ? new AuthError('OTP_ATTEMPTS_EXHAUSTED', 409, 'Попытки исчерпаны. Запросите новый код.')
        : new AuthError('INVALID_OTP', 401, 'Неверный код.'),
    };
  }
  const [consumed] = await tx.update(contactVerificationChallenges).set({ consumedAt: now }).where(and(
    eq(contactVerificationChallenges.id, challenge.id),
    isNull(contactVerificationChallenges.consumedAt),
    isNull(contactVerificationChallenges.supersededAt),
    gt(contactVerificationChallenges.expiresAt, now),
  )).returning({ phoneE164: contactVerificationChallenges.phoneE164 });
  if (!consumed) {
    return { ok: false, error: new AuthError('OTP_NOT_ACTIVE', 409, 'Код больше недействителен. Запросите новый.') };
  }
  await wipeEncryptedOtpForChallenge(tx, challenge.id);
  return { ok: true, phoneE164: consumed.phoneE164 };
}

// Legacy throwing wrapper for non-transactional callers.
export async function consumeContactVerification(
  tx: Pick<Database, 'select' | 'update' | 'execute'>,
  ownerUserId: string,
  input: { challengeId: string; code: string },
  dependencies: { clock?: IdentityClock; config?: IdentityConfig } = {},
): Promise<string> {
  const outcome = await tryConsumeContactVerification(tx, ownerUserId, input, dependencies);
  if (!outcome.ok) throw outcome.error;
  return outcome.phoneE164;
}
