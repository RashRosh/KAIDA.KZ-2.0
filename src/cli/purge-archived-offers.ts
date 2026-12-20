import 'dotenv/config';
import { createDatabase } from '../db/client';
import { readActualityPolicy } from '../modules/offers/actuality/actuality';
import { purgeExpiredArchivedCards } from '../modules/offers/application/delete-archived-card';
import { readArchiveRetentionHours } from '../modules/offers/archive/archive';

// Operator command (seller-archive §4.6, P3 schedule): soft-deletes archived cards whose archive expired —
// ACTUALITY_ARCHIVE_HOURS (default 336) + ARCHIVE_RETENTION_HOURS (default 720) since the latest switched-on confirmation.
// Never touches switched-off or operator-removed cards, photos, files or reports. Prints aggregate counts only (no PII).
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const dryRun = process.argv.includes('--dry-run');
  const archiveHours = readActualityPolicy().archiveHours;
  const retentionHours = readArchiveRetentionHours();
  const { db, pool } = createDatabase(url);
  try {
    const result = await purgeExpiredArchivedCards(db, { dryRun, archiveHours, archiveRetentionHours: retentionHours });
    console.log(dryRun
      ? `Archived cards that would be deleted (archive ${archiveHours}h + retention ${retentionHours}h): cards=${result.candidates}.`
      : `Archived cards deleted (archive ${archiveHours}h + retention ${retentionHours}h): cards=${result.cardsDeleted}, offers=${result.offersDeleted}, skipped=${result.skipped}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Archive purge failed');
  process.exitCode = 1;
});
