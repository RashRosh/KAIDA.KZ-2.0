import 'dotenv/config';
import { createDatabase } from '../db/client';
import { purgeBuyerActionEvents } from '../modules/buyer-action-events/application/purge-buyer-action-events';
import { readBuyerActionEventsConfig } from '../modules/buyer-action-events/config';

// Operator command (docs/slices/buyer-action-events §3.8): delete buyer tap events older than BUYER_ACTION_EVENTS_RETENTION_DAYS
// (default 90). Run it daily from an external scheduler; `--dry-run` only reports. Prints counts and ages only.
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const dryRun = process.argv.includes('--dry-run');
  const { retentionDays } = readBuyerActionEventsConfig();
  const { db, pool } = createDatabase(url);
  try {
    const result = await purgeBuyerActionEvents(db, { retentionDays, dryRun });
    console.log(`Buyer action events ${dryRun ? 'that would be removed' : 'removed'} (older than ${retentionDays} days): ${result.deleted}. Oldest remaining: ${result.oldestRemainingDays === null ? 'none' : `${result.oldestRemainingDays} days`}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Buyer action events purge failed');
  process.exitCode = 1;
});
