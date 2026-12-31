import 'dotenv/config';
import { createDatabase } from '../db/client';
import {
  DEFAULT_IDENTITY_OTP_RETENTION_HOURS,
  purgeExpiredIdentityRecords,
} from '../modules/identity/application/purge-expired-identity';

// Operator / scheduler command (PH4 pilot-api-abuse-hardening, O-ABUSE / O-AUTH):
// Deletes expired auth_sessions and >24h expired OTP challenges & Telegram link tokens under DML-only kaida_app role.
// Never prints phones, user IDs, or tokens.
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const dryRun = process.argv.includes('--dry-run');
  const { db, pool } = createDatabase(url, { statementTimeoutMs: 0 });
  try {
    const result = await purgeExpiredIdentityRecords(db, { dryRun });
    const mode = dryRun ? 'would be removed' : 'removed';
    console.log(
      `Identity records ${mode} (sessions expired, OTP/tokens older than ${DEFAULT_IDENTITY_OTP_RETENTION_HOURS}h): sessionsDeleted=${result.sessionsDeleted}, loginChallengesDeleted=${result.loginChallengesDeleted}, contactChallengesDeleted=${result.contactChallengesDeleted}, telegramOtpTokensDeleted=${result.telegramOtpTokensDeleted}, telegramContactTokensDeleted=${result.telegramContactTokensDeleted}, smsDispatchesDeleted=${result.smsDispatchesDeleted}.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Identity purge failed');
  process.exitCode = 1;
});
