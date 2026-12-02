import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';

// buyer-action-events retention (docs/slices/buyer-action-events §3.8): delete events older than the retention period. The
// operator runs `pnpm buyer-action-events:purge` daily from an external scheduler; it is idempotent. The actual retention is
// the period plus the interval between successful runs — the app itself cannot guarantee more (same limit as D0 §3.10).

export type PurgeResult = {
  // Rows removed (or, in a dry run, rows that would be removed).
  deleted: number;
  // The age in whole days of the oldest event that remains, or null when the table is empty.
  oldestRemainingDays: number | null;
};

export async function purgeBuyerActionEvents(
  db: Database,
  options: { retentionDays: number; now?: Date; dryRun?: boolean; batchSize?: number },
): Promise<PurgeResult> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - options.retentionDays * 86_400_000).toISOString();
  let deleted = 0;
  if (options.dryRun) {
    const counted = await db.execute<{ count: string }>(sql`select count(*)::text as count from buyer_action_events where occurred_at < ${cutoff}::timestamptz`);
    deleted = Number(counted.rows[0]?.count ?? 0);
  } else {
    const batch = options.batchSize ?? 5000;
    for (;;) {
      const result = await db.execute(sql`
        delete from buyer_action_events
        where id in (select id from buyer_action_events where occurred_at < ${cutoff}::timestamptz order by occurred_at limit ${batch})`);
      const removed = result.rowCount ?? 0;
      deleted += removed;
      if (removed < batch) break;
    }
  }
  const oldest = await db.execute<{ oldest: string | null }>(sql`select min(occurred_at)::text as oldest from buyer_action_events`);
  const oldestValue = oldest.rows[0]?.oldest;
  return {
    deleted,
    oldestRemainingDays: oldestValue ? Math.floor((now.getTime() - new Date(oldestValue).getTime()) / 86_400_000) : null,
  };
}
