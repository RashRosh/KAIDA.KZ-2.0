import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';

type Db = Pick<Database, 'execute'>;

export const DEFAULT_IDENTITY_OTP_RETENTION_HOURS = 24;
export const DEFAULT_SMS_DISPATCH_RETENTION_DAYS = 30;
const BATCH_LIMIT = 5_000;

export interface PurgeExpiredIdentityOptions {
  now?: Date;
  dryRun?: boolean;
  retentionHours?: number;
  smsDispatchRetentionDays?: number;
  otpRateWindowSeconds?: number;
}

export interface PurgeExpiredIdentityResult {
  sessionsDeleted: number;
  loginChallengesDeleted: number;
  contactChallengesDeleted: number;
  telegramOtpTokensDeleted: number;
  telegramContactTokensDeleted: number;
  smsDispatchesDeleted: number;
}

function readOtpWindowSecondsFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const windowSec = Number.parseInt(env.IDENTITY_OTP_REQUEST_WINDOW_SECONDS ?? '', 10);
  const intervalSec = Number.parseInt(env.IDENTITY_OTP_RESEND_INTERVAL_SECONDS ?? '', 10);
  const w = Number.isFinite(windowSec) && windowSec > 0 ? windowSec : 900;
  const i = Number.isFinite(intervalSec) && intervalSec > 0 ? intervalSec : 60;
  return Math.max(w, i);
}

async function deleteInBatches(
  db: Db,
  runBatch: () => Promise<number>,
): Promise<number> {
  let total = 0;
  while (true) {
    const deleted = await runBatch();
    total += deleted;
    if (deleted < BATCH_LIMIT) break;
  }
  return total;
}

/**
 * PH4 (`pnpm identity:purge`):
 * Deletes expired `auth_sessions` (`expires_at < now`) and expired >24h OTP / Telegram link token rows
 * (`auth_otp_challenges`, `contact_verification_challenges`, `telegram_otp_link_tokens`, `telegram_contact_link_tokens`)
 * strictly using standard DML (`SELECT`, `DELETE`) compatible with the least-privilege `kaida_app` DB role.
 * Never touches active sessions, challenges inside the rate-limit window, `telegram_otp_links`, `seller_telegram_contacts`,
 * or `operator_manual_otp_events`.
 */
export async function purgeExpiredIdentityRecords(
  db: Db,
  options: PurgeExpiredIdentityOptions = {},
): Promise<PurgeExpiredIdentityResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun === true;
  const retentionHours = Math.max(1, options.retentionHours ?? DEFAULT_IDENTITY_OTP_RETENTION_HOURS);
  const smsDispatchRetentionDays = Math.max(2, options.smsDispatchRetentionDays ?? DEFAULT_SMS_DISPATCH_RETENTION_DAYS);
  const rateWindowSeconds = Math.max(60, options.otpRateWindowSeconds ?? readOtpWindowSecondsFromEnv());

  const retentionCutoffMs = now.getTime() - retentionHours * 3_600_000;
  const windowCutoffMs = now.getTime() - rateWindowSeconds * 1_000;
  const challengeCutoff = new Date(Math.min(retentionCutoffMs, windowCutoffMs));
  const tokenCutoff = new Date(retentionCutoffMs);
  const smsDispatchCutoff = new Date(now.getTime() - smsDispatchRetentionDays * 86_400_000);

  if (dryRun) {
    const [sessionsRes, loginRes, contactRes, tgOtpRes, tgContactRes, smsRes] = await Promise.all([
      db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM auth_sessions WHERE expires_at < ${now}`),
      db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n
        FROM auth_otp_challenges
        WHERE expires_at < ${challengeCutoff} AND created_at < ${challengeCutoff}
      `),
      db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n
        FROM contact_verification_challenges
        WHERE expires_at < ${challengeCutoff} AND created_at < ${challengeCutoff}
      `),
      db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n
        FROM telegram_otp_link_tokens
        WHERE expires_at < ${tokenCutoff}
      `),
      db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n
        FROM telegram_contact_link_tokens
        WHERE expires_at < ${tokenCutoff}
      `),
      db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n
        FROM auth_otp_sms_dispatches
        WHERE created_at < ${smsDispatchCutoff}
      `),
    ]);
    return {
      sessionsDeleted: sessionsRes.rows[0]?.n ?? 0,
      loginChallengesDeleted: loginRes.rows[0]?.n ?? 0,
      contactChallengesDeleted: contactRes.rows[0]?.n ?? 0,
      telegramOtpTokensDeleted: tgOtpRes.rows[0]?.n ?? 0,
      telegramContactTokensDeleted: tgContactRes.rows[0]?.n ?? 0,
      smsDispatchesDeleted: smsRes.rows[0]?.n ?? 0,
    };
  }

  const sessionsDeleted = await deleteInBatches(db, async () => {
    const res = await db.execute<{ n: number }>(sql`
      WITH doomed AS (
        SELECT id FROM auth_sessions
        WHERE expires_at < ${now}
        LIMIT ${BATCH_LIMIT}
      ),
      deleted AS (
        DELETE FROM auth_sessions WHERE id IN (SELECT id FROM doomed) RETURNING 1
      )
      SELECT count(*)::int AS n FROM deleted
    `);
    return res.rows[0]?.n ?? 0;
  });

  const loginChallengesDeleted = await deleteInBatches(db, async () => {
    const res = await db.execute<{ n: number }>(sql`
      WITH doomed AS (
        SELECT id FROM auth_otp_challenges
        WHERE expires_at < ${challengeCutoff} AND created_at < ${challengeCutoff}
        LIMIT ${BATCH_LIMIT}
      ),
      deleted AS (
        DELETE FROM auth_otp_challenges WHERE id IN (SELECT id FROM doomed) RETURNING 1
      )
      SELECT count(*)::int AS n FROM deleted
    `);
    return res.rows[0]?.n ?? 0;
  });

  const contactChallengesDeleted = await deleteInBatches(db, async () => {
    const res = await db.execute<{ n: number }>(sql`
      WITH doomed AS (
        SELECT id FROM contact_verification_challenges
        WHERE expires_at < ${challengeCutoff} AND created_at < ${challengeCutoff}
        LIMIT ${BATCH_LIMIT}
      ),
      deleted AS (
        DELETE FROM contact_verification_challenges WHERE id IN (SELECT id FROM doomed) RETURNING 1
      )
      SELECT count(*)::int AS n FROM deleted
    `);
    return res.rows[0]?.n ?? 0;
  });

  const telegramOtpTokensDeleted = await deleteInBatches(db, async () => {
    const res = await db.execute<{ n: number }>(sql`
      WITH doomed AS (
        SELECT token_digest FROM telegram_otp_link_tokens
        WHERE expires_at < ${tokenCutoff}
        LIMIT ${BATCH_LIMIT}
      ),
      deleted AS (
        DELETE FROM telegram_otp_link_tokens WHERE token_digest IN (SELECT token_digest FROM doomed) RETURNING 1
      )
      SELECT count(*)::int AS n FROM deleted
    `);
    return res.rows[0]?.n ?? 0;
  });

  const telegramContactTokensDeleted = await deleteInBatches(db, async () => {
    const res = await db.execute<{ n: number }>(sql`
      WITH doomed AS (
        SELECT token_digest FROM telegram_contact_link_tokens
        WHERE expires_at < ${tokenCutoff}
        LIMIT ${BATCH_LIMIT}
      ),
      deleted AS (
        DELETE FROM telegram_contact_link_tokens WHERE token_digest IN (SELECT token_digest FROM doomed) RETURNING 1
      )
      SELECT count(*)::int AS n FROM deleted
    `);
    return res.rows[0]?.n ?? 0;
  });

  const smsDispatchesDeleted = await deleteInBatches(db, async () => {
    const res = await db.execute<{ n: number }>(sql`
      WITH doomed AS (
        SELECT challenge_id FROM auth_otp_sms_dispatches
        WHERE created_at < ${smsDispatchCutoff}
        LIMIT ${BATCH_LIMIT}
      ),
      deleted AS (
        DELETE FROM auth_otp_sms_dispatches WHERE challenge_id IN (SELECT challenge_id FROM doomed) RETURNING 1
      )
      SELECT count(*)::int AS n FROM deleted
    `);
    return res.rows[0]?.n ?? 0;
  });

  return {
    sessionsDeleted,
    loginChallengesDeleted,
    contactChallengesDeleted,
    telegramOtpTokensDeleted,
    telegramContactTokensDeleted,
    smsDispatchesDeleted,
  };
}
