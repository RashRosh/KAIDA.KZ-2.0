import 'dotenv/config';
import { createDatabase } from '../db/client';
import {
  purgeModerationRecords,
  readModerationRetentionConfig,
} from '../modules/moderation/application/purge-moderation-records';

// Operator command (P3 pilot-perimeter-retention, O-ABUSE 2A):
// Deletes closed offer_reports and ended unreferenced offer_card_removals older than MODERATION_RETENTION_DAYS (default 365).
// Never deletes open reports, active removals, visit_outcomes, or photos. Prints aggregate counts only.
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const dryRun = process.argv.includes('--dry-run');
  const { retentionDays } = readModerationRetentionConfig();
  const { db, pool } = createDatabase(url);
  try {
    const result = await purgeModerationRecords(db, { retentionDays, dryRun });
    const mode = dryRun ? 'would be removed' : 'removed';
    console.log(
      `Moderation records ${mode} (older than ${retentionDays} days): reportsDeleted=${result.reportsDeleted}, removalsDeleted=${result.removalsDeleted}, oldestRemainingDays=${result.oldestRemainingDays === null ? 'none' : result.oldestRemainingDays}.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Moderation purge failed');
  process.exitCode = 1;
});
