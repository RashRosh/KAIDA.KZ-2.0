import 'dotenv/config';
import { createDatabase } from '../../../src/db/client';
import { purgeBuyerActionEvents } from '../../../src/modules/buyer-action-events/application/purge-buyer-action-events';
import { readBuyerActionEventsConfig } from '../../../src/modules/buyer-action-events/config';
import {
  DEFAULT_IDENTITY_OTP_RETENTION_HOURS,
  purgeExpiredIdentityRecords,
} from '../../../src/modules/identity/application/purge-expired-identity';
import { loadSourceProtection } from '../../../src/modules/identity/source/source-protection';
import { sourceWorkerHealthy } from '../../../src/modules/identity/source/source.repository';
import {
  purgeModerationRecords,
  readModerationRetentionConfig,
} from '../../../src/modules/moderation/application/purge-moderation-records';
import { purgeSearchEvents } from '../../../src/modules/search-events/application/purge-search-events';
import { readActualityPolicy } from '../../../src/modules/offers/actuality/actuality';
import { purgeExpiredArchivedCards } from '../../../src/modules/offers/application/delete-archived-card';
import { readArchiveRetentionHours } from '../../../src/modules/offers/archive/archive';
import { readSearchEventsConfig } from '../../../src/modules/search-events/config';
import { checkRuntimeEnvironment, formatFinding, hasErrors } from '../preflight-rules';

// P3 + PH4 `pnpm deploy:verify-retention`:
// Verifies perimeter & retention readiness before unlocking organic analytics or trusted-proxy live traffic:
// 1. Offline/runtime preflight rules on the current environment.
// 2. Dry-run of all 5 retention purge jobs (search_events 90d, buyer_action_events 90d, moderation 365d, archived cards 30d, identity sessions/OTP 24h).
// 3. When IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy, verifies live otp-source:maintenance worker heartbeat.
// Prints aggregate counts and findings only — never secrets, query text, or personal data.

async function main(): Promise<number> {
  const skipPreflight = process.argv.includes('--skip-preflight');
  let failed = false;

  if (!skipPreflight) {
    const findings = checkRuntimeEnvironment(process.env);
    for (const finding of findings) {
      console.log(formatFinding(finding));
    }
    if (hasErrors(findings)) {
      console.error('FAIL  preflight: runtime environment preflight reported errors.');
      failed = true;
    }
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('FAIL  database: DATABASE_URL is required.');
    return 2;
  }

  const { db, pool } = createDatabase(databaseUrl);
  try {
    const searchCfg = readSearchEventsConfig(process.env);
    const searchDry = await purgeSearchEvents(db, { retentionDays: searchCfg.retentionDays, dryRun: true });
    console.log(
      `INFO  search-events-dry-run: retention=${searchCfg.retentionDays}d, wouldDelete=${searchDry.deleted}, oldestRemainingDays=${searchDry.oldestRemainingDays ?? 'none'}.`,
    );

    const buyerActionCfg = readBuyerActionEventsConfig(process.env);
    const buyerActionDry = await purgeBuyerActionEvents(db, {
      retentionDays: buyerActionCfg.retentionDays,
      dryRun: true,
    });
    console.log(
      `INFO  buyer-action-events-dry-run: retention=${buyerActionCfg.retentionDays}d, wouldDelete=${buyerActionDry.deleted}, oldestRemainingDays=${buyerActionDry.oldestRemainingDays ?? 'none'}.`,
    );

    const moderationCfg = readModerationRetentionConfig(process.env);
    const moderationDry = await purgeModerationRecords(db, {
      retentionDays: moderationCfg.retentionDays,
      dryRun: true,
    });
    console.log(
      `INFO  moderation-dry-run: retention=${moderationCfg.retentionDays}d, reportsWouldDelete=${moderationDry.reportsDeleted}, removalsWouldDelete=${moderationDry.removalsDeleted}, oldestRemainingDays=${moderationDry.oldestRemainingDays ?? 'none'}.`,
    );

    const archiveHours = readActualityPolicy(process.env).archiveHours;
    const archiveRetentionHours = readArchiveRetentionHours(process.env);
    const archiveDry = await purgeExpiredArchivedCards(db, { dryRun: true, archiveHours, archiveRetentionHours });
    console.log(
      `INFO  archive-purge-dry-run: archive=${archiveHours}h, retention=${archiveRetentionHours}h, cardsWouldDelete=${archiveDry.candidates}.`,
    );

    const identityDry = await purgeExpiredIdentityRecords(db, { dryRun: true });
    console.log(
      `INFO  identity-purge-dry-run: otpRetention=${DEFAULT_IDENTITY_OTP_RETENTION_HOURS}h, sessionsWouldDelete=${identityDry.sessionsDeleted}, loginChallengesWouldDelete=${identityDry.loginChallengesDeleted}, contactChallengesWouldDelete=${identityDry.contactChallengesDeleted}, tgOtpTokensWouldDelete=${identityDry.telegramOtpTokensDeleted}, tgContactTokensWouldDelete=${identityDry.telegramContactTokensDeleted}.`,
    );

    if ((process.env.IDENTITY_OTP_SOURCE_PROTECTION ?? 'off').trim() === 'trusted-proxy') {
      try {
        const sourceCfg = loadSourceProtection(process.env);
        if (!sourceCfg || !(await sourceWorkerHealthy(db, sourceCfg))) {
          console.error('ERROR otp-source-health: OTP source cleanup worker heartbeat is missing or stale (>15 min).');
          failed = true;
        } else {
          console.log('INFO  otp-source-health: OTP source cleanup worker heartbeat is healthy.');
        }
      } catch {
        console.error('ERROR otp-source-health: OTP source protection configuration is invalid.');
        failed = true;
      }
    } else {
      console.log('INFO  otp-source-health: skipped (IDENTITY_OTP_SOURCE_PROTECTION=off).');
    }
  } catch {
    console.error('ERROR retention-verify: database connection or dry-run purge check failed.');
    failed = true;
  } finally {
    await pool.end().catch(() => undefined);
  }

  if (failed) {
    console.error('Retention and perimeter verification FAILED.');
    return 2;
  }
  console.log('Retention and perimeter verification PASSED.');
  return 0;
}

main().then(
  (code) => { process.exitCode = code; },
  () => {
    console.error('Retention and perimeter verification failed unexpectedly.');
    process.exitCode = 3;
  },
);
