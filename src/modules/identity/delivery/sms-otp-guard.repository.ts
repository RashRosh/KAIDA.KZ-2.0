import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { authOtpSmsBudgetCounters, authOtpSmsDispatches } from '../db/auth-otp-sms-dispatches.table';
import type { OtpPurpose } from './otp-delivery';

export type SmsOtpDispatchStatus = 'pending' | 'sent' | 'failed' | 'ambiguous_timeout';
export type SmsOtpFinalDispatchStatus = Exclude<SmsOtpDispatchStatus, 'pending'>;

export type SmsOtpReservationResult =
  | { ok: true }
  | { ok: false; reason: 'duplicate_challenge' | 'daily_cap_reached' | 'total_cap_reached' };

export interface SmsOtpGuardStore {
  reserve(input: {
    challengeId: string;
    dayUtc: string;
    purpose: OtpPurpose;
    dailyCap: number;
    totalCap: number;
    now: Date;
  }): Promise<SmsOtpReservationResult>;
  finalize(input: {
    challengeId: string;
    status: SmsOtpFinalDispatchStatus;
    completedAt: Date;
  }): Promise<void>;
}

const GLOBAL_BUDGET_SCOPE = 'global';
const SMS_BUDGET_ADVISORY_LOCK_KEY = createHash('sha256')
  .update('astap-sms-otp-budget-lock-v1', 'utf8')
  .digest()
  .readBigInt64BE(0)
  .toString();

/**
 * Atomically reserves one outbound SMS attempt under a global PostgreSQL transaction advisory lock:
 * 1. Refuses duplicate `challenge_id` (1-SMS-per-challenge idempotency, 0 increment).
 * 2. Conservatively counts ALL reserved rows in `auth_otp_sms_dispatches` for `day_utc`
 *    (pending, sent, failed, ambiguous_timeout) against `dailyCap`.
 * 3. Checks durable `auth_otp_sms_budget_counters` (`scope = 'global'`) against `totalCap`.
 * 4. Inserts the `pending` dispatch row AND increments `total_attempts` in the same transaction.
 */
export async function reserveSmsOtpDispatch(
  db: Database,
  input: {
    challengeId: string;
    dayUtc: string;
    purpose: OtpPurpose;
    dailyCap: number;
    totalCap: number;
    now: Date;
  },
): Promise<SmsOtpReservationResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SMS_BUDGET_ADVISORY_LOCK_KEY}::bigint)`);

    const [existing] = await tx
      .select({ challengeId: authOtpSmsDispatches.challengeId })
      .from(authOtpSmsDispatches)
      .where(eq(authOtpSmsDispatches.challengeId, input.challengeId))
      .limit(1);
    if (existing) {
      return { ok: false, reason: 'duplicate_challenge' };
    }

    const [dailyCountRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(authOtpSmsDispatches)
      .where(eq(authOtpSmsDispatches.dayUtc, input.dayUtc));
    if ((dailyCountRow?.count ?? 0) >= input.dailyCap) {
      return { ok: false, reason: 'daily_cap_reached' };
    }

    const [budgetRow] = await tx
      .select({ totalAttempts: authOtpSmsBudgetCounters.totalAttempts })
      .from(authOtpSmsBudgetCounters)
      .where(eq(authOtpSmsBudgetCounters.scope, GLOBAL_BUDGET_SCOPE))
      .limit(1);
    if ((budgetRow?.totalAttempts ?? 0) >= input.totalCap) {
      return { ok: false, reason: 'total_cap_reached' };
    }

    await tx.insert(authOtpSmsDispatches).values({
      challengeId: input.challengeId,
      dayUtc: input.dayUtc,
      purpose: input.purpose,
      status: 'pending',
      createdAt: input.now,
      completedAt: null,
    });

    await tx
      .insert(authOtpSmsBudgetCounters)
      .values({
        scope: GLOBAL_BUDGET_SCOPE,
        totalAttempts: 1,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: authOtpSmsBudgetCounters.scope,
        set: {
          totalAttempts: sql`${authOtpSmsBudgetCounters.totalAttempts} + 1`,
          updatedAt: input.now,
        },
      });

    return { ok: true };
  });
}

export async function finalizeSmsOtpDispatch(
  db: Database,
  input: {
    challengeId: string;
    status: SmsOtpFinalDispatchStatus;
    completedAt: Date;
  },
): Promise<void> {
  await db
    .update(authOtpSmsDispatches)
    .set({
      status: input.status,
      completedAt: input.completedAt,
    })
    .where(and(
      eq(authOtpSmsDispatches.challengeId, input.challengeId),
      eq(authOtpSmsDispatches.status, 'pending'),
    ));
}

export function createDatabaseSmsOtpGuardStore(db: Database): SmsOtpGuardStore {
  return {
    reserve: (input) => reserveSmsOtpDispatch(db, input),
    finalize: (input) => finalizeSmsOtpDispatch(db, input),
  };
}
