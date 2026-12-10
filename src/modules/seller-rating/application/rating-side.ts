import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';

type Db = Pick<Database, 'execute'>;

// Operator view of one complaint's rating side: seller reply and whether the answer can count.
export async function complaintRatingSide(db: Db, reportId: string) {
  const reply = await db.execute<{ reply: 'fixed' | 'disagree'; comment: string; created_at: Date }>(
    sql`select reply, comment, created_at from offer_report_seller_replies where report_id=${reportId}`);
  const outcome = await db.execute<{ id: string; excluded: boolean; created_at: Date; server_visit_signal: boolean }>(sql`select v.id, v.created_at, v.server_visit_signal,
    exists(select 1 from visit_outcome_rating_exclusions e where e.outcome_id=v.id) as excluded
    from visit_outcomes v where v.report_id=${reportId} and v.is_verified order by v.created_at limit 1`);
  const r = reply.rows[0];
  const o = outcome.rows[0];
  return {
    sellerReply: r ? { kind: r.reply, comment: r.comment, at: new Date(r.created_at).toISOString() } : null,
    rating: o ? { countable: true, excluded: o.excluded, visitSignal: o.server_visit_signal } : { countable: false, excluded: false, visitSignal: false },
  };
}
