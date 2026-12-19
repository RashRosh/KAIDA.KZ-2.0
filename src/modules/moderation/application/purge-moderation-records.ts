import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';

// P3 (pilot-perimeter-retention, O-ABUSE 2A): 1-year retention purge for closed offer reports
// and ended, unreferenced offer card removals.
// Strict invariants:
// 1. Open reports (`closed_at IS NULL`) are NEVER deleted.
// 2. Active removals (`restored_at IS NULL AND cleared_at IS NULL`) are NEVER deleted.
// 3. Ended removals still referenced by any remaining `offer_reports.moderation_id` are NEVER deleted.
// 4. `visit_outcomes` rows are NEVER deleted (`report_id` becomes NULL via ON DELETE SET NULL).
// 5. `photos` rows and `PHOTO_STORAGE_DIR` files are NEVER deleted (preserves R2 backup/restore immutability).

export const DEFAULT_MODERATION_RETENTION_DAYS = 365;
export const MIN_MODERATION_RETENTION_DAYS = 30;
export const MAX_MODERATION_RETENTION_DAYS = 3650;

export type ModerationRetentionConfig = {
  retentionDays: number;
};

export function readModerationRetentionConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ModerationRetentionConfig {
  const raw = (env.MODERATION_RETENTION_DAYS ?? '').trim();
  if (raw === '' || !/^\d+$/.test(raw)) {
    return { retentionDays: DEFAULT_MODERATION_RETENTION_DAYS };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < MIN_MODERATION_RETENTION_DAYS || parsed > MAX_MODERATION_RETENTION_DAYS) {
    return { retentionDays: DEFAULT_MODERATION_RETENTION_DAYS };
  }
  return { retentionDays: parsed };
}

export type ModerationPurgeResult = {
  reportsDeleted: number;
  removalsDeleted: number;
  oldestRemainingReportDays: number | null;
  oldestRemainingRemovalDays: number | null;
  oldestRemainingDays: number | null;
};

function wholeDaysAgo(isoTimestamp: string | null | undefined, nowMs: number): number | null {
  if (!isoTimestamp) return null;
  return Math.max(0, Math.floor((nowMs - new Date(isoTimestamp).getTime()) / 86_400_000));
}

export async function purgeModerationRecords(
  db: Database,
  options: { retentionDays?: number; now?: Date; dryRun?: boolean; batchSize?: number } = {},
): Promise<ModerationPurgeResult> {
  const retentionDays = options.retentionDays ?? DEFAULT_MODERATION_RETENTION_DAYS;
  if (!Number.isInteger(retentionDays) || retentionDays < MIN_MODERATION_RETENTION_DAYS || retentionDays > MAX_MODERATION_RETENTION_DAYS) {
    throw new Error(`retentionDays must be an integer between ${MIN_MODERATION_RETENTION_DAYS} and ${MAX_MODERATION_RETENTION_DAYS}`);
  }

  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const cutoffIso = new Date(nowMs - retentionDays * 86_400_000).toISOString();

  let reportsDeleted = 0;
  let removalsDeleted = 0;

  if (options.dryRun) {
    const countedReports = await db.execute<{ count: string }>(sql`
      SELECT count(*)::text AS count
      FROM offer_reports
      WHERE closed_at IS NOT NULL
        AND closed_at < ${cutoffIso}::timestamptz
    `);
    reportsDeleted = Number(countedReports.rows[0]?.count ?? 0);

    // Dry-run matches live execution: ignore references from reports that step 1 would delete.
    const countedRemovals = await db.execute<{ count: string }>(sql`
      SELECT count(*)::text AS count
      FROM offer_card_removals ocr
      WHERE (ocr.restored_at IS NOT NULL OR ocr.cleared_at IS NOT NULL)
        AND COALESCE(ocr.restored_at, ocr.cleared_at) < ${cutoffIso}::timestamptz
        AND NOT EXISTS (
          SELECT 1
          FROM offer_reports r
          WHERE r.moderation_id = ocr.id
            AND NOT (r.closed_at IS NOT NULL AND r.closed_at < ${cutoffIso}::timestamptz)
        )
    `);
    removalsDeleted = Number(countedRemovals.rows[0]?.count ?? 0);
  } else {
    const batch = Math.max(1, options.batchSize ?? 5000);

    // Step 1: delete closed reports older than retentionDays (cascades offer_report_photos,
    // offer_report_receipts, offer_report_seller_replies; sets visit_outcomes.report_id = NULL).
    for (;;) {
      const removed = await db.execute(sql`
        DELETE FROM offer_reports
        WHERE id IN (
          SELECT id
          FROM offer_reports
          WHERE closed_at IS NOT NULL
            AND closed_at < ${cutoffIso}::timestamptz
          ORDER BY closed_at, id
          LIMIT ${batch}
        )
      `);
      const count = removed.rowCount ?? 0;
      reportsDeleted += count;
      if (count < batch) break;
    }

    // Step 2: delete ended removals older than retentionDays with no remaining offer_reports references.
    // Ordered by (card_id, id) so the AFTER DELETE trigger acquires card advisory locks deterministically.
    for (;;) {
      const removed = await db.execute(sql`
        DELETE FROM offer_card_removals
        WHERE id IN (
          SELECT ocr.id
          FROM offer_card_removals ocr
          WHERE (ocr.restored_at IS NOT NULL OR ocr.cleared_at IS NOT NULL)
            AND COALESCE(ocr.restored_at, ocr.cleared_at) < ${cutoffIso}::timestamptz
            AND NOT EXISTS (
              SELECT 1 FROM offer_reports r WHERE r.moderation_id = ocr.id
            )
          ORDER BY ocr.card_id, ocr.id
          LIMIT ${batch}
        )
      `);
      const count = removed.rowCount ?? 0;
      removalsDeleted += count;
      if (count < batch) break;
    }
  }

  const oldestReport = await db.execute<{ oldest: string | null }>(sql`
    SELECT min(closed_at)::text AS oldest
    FROM offer_reports
    WHERE closed_at IS NOT NULL
  `);
  const oldestRemoval = await db.execute<{ oldest: string | null }>(sql`
    SELECT min(COALESCE(restored_at, cleared_at))::text AS oldest
    FROM offer_card_removals
    WHERE restored_at IS NOT NULL OR cleared_at IS NOT NULL
  `);

  const oldestRemainingReportDays = wholeDaysAgo(oldestReport.rows[0]?.oldest, nowMs);
  const oldestRemainingRemovalDays = wholeDaysAgo(oldestRemoval.rows[0]?.oldest, nowMs);
  const ages = [oldestRemainingReportDays, oldestRemainingRemovalDays].filter((v): v is number => v !== null);
  const oldestRemainingDays = ages.length > 0 ? Math.max(...ages) : null;

  return {
    reportsDeleted,
    removalsDeleted,
    oldestRemainingReportDays,
    oldestRemainingRemovalDays,
    oldestRemainingDays,
  };
}
