import { sql } from 'drizzle-orm';
import { getDatabase, type Database } from '../../../db/client';
import type { ReportEvidence } from '../../moderation/contracts/report.contract';
import type { ProblemReason } from '../../moderation/contracts/visit-outcome.contract';
import { complaintState, computeSellerRating, countedComplaints, RATING_RULES, replyDeadline, isCounted } from '../domain/seller-rating';
import {
  SellerRatingError,
  type SellerComplaint,
  type SellerComplaintsView,
  type SellerReplyInput,
} from '../contracts/seller-rating.contract';
import { loadRatingAnswers } from './rating-store';

type Dependencies = { database?: Database; clock?: () => Date };
const DAY_MS = 86_400_000;

type ComplaintRow = { outcome_id: string; report_id: string; card_id: string | null; created_at: Date; reason: ProblemReason; evidence: ReportEvidence };

// §3.4 / §3.7: the seller's complaints from verified buyers (the ones that can count), newest first, without buyer identity
// or buyer comment; plus the seller's own current rating.
export async function listSellerComplaints(sellerId: string, deps: Dependencies = {}): Promise<SellerComplaintsView> {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? (() => new Date()))();
  const answers = await loadRatingAnswers(db, sellerId, now);
  const byId = new Map(answers.map((a) => [a.id, a]));
  const from = new Date(now.getTime() - RATING_RULES.ratingWindowDays * DAY_MS);
  const rows = await db.execute<ComplaintRow>(sql`
    select v.id as outcome_id, v.report_id, off.card_id as card_id, v.created_at, v.reason, o.evidence
    from visit_outcomes v
    join offer_reports o on o.id=v.report_id
    left join offers off on off.id=o.offer_id and off.seller_id=v.seller_id and off.deleted_at is null
    where v.seller_id=${sellerId} and v.is_verified and v.outcome='problem' and v.created_at >= ${from} and v.created_at <= ${now}
    order by v.created_at desc, v.id desc limit 100`);
  const complaints: SellerComplaint[] = [];
  for (const row of rows.rows) {
    const answer = byId.get(row.outcome_id);
    // The seller's own answers are not in `answers` and are not shown as complaints.
    if (!answer) continue;
    const state = complaintState(answer, now);
    const point = row.evidence.points.find((p) => p.offerId === row.evidence.offerId);
    complaints.push({
      id: row.report_id,
      cardId: row.card_id ?? null,
      at: new Date(row.created_at).toISOString(),
      reason: row.reason,
      title: row.evidence.title,
      locationName: point?.name ?? null,
      deadline: replyDeadline(answer.createdAt).toISOString(),
      state: answer.reply ? 'replied' : state.kind === 'pending' ? 'awaiting' : 'expired',
      reply: answer.reply ? { kind: answer.reply.kind, at: answer.reply.at.toISOString() } : null,
      awaitingOperator: state.kind === 'pending' && state.disputed,
      autoRejected: state.kind === 'rejected' && state.automatic,
      counted: isCounted(answer, now),
    });
  }
  const recent = countedComplaints(answers, now).count;
  return {
    checkCards: recent >= RATING_RULES.complaintsThreshold ? recent : null,
    rating: computeSellerRating(answers, now),
    complaints,
    awaitingCount: complaints.filter((c) => c.state === 'awaiting').length,
  };
}

// §3.4: one reply per complaint, only within 72 hours, only by the seller of the complained Offer. A repeat of the same reply
// is accepted again; a different second reply is refused.
export async function replyToComplaint(sellerId: string, reportId: string, input: SellerReplyInput, deps: Dependencies = {}) {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? (() => new Date()))();
  return db.transaction(async (tx) => {
    const target = await tx.execute<{ created_at: Date; owner_user_id: string | null; reporter_user_id: string }>(sql`
      select v.created_at, s.owner_user_id, v.reporter_user_id from visit_outcomes v join sellers s on s.id=v.seller_id
      where v.report_id=${reportId} and v.seller_id=${sellerId} and v.is_verified and v.outcome='problem'
      order by v.created_at limit 1`);
    const row = target.rows[0];
    if (!row || row.owner_user_id === row.reporter_user_id) throw new SellerRatingError('NOT_FOUND', 404);
    await tx.execute(sql`select id from offer_reports where id=${reportId} for update`);
    const existing = await tx.execute<{ reply: 'fixed' | 'disagree'; comment: string; created_at: Date }>(
      sql`select reply, comment, created_at from offer_report_seller_replies where report_id=${reportId}`);
    if (existing.rows[0]) {
      const prev = existing.rows[0];
      if (prev.reply === input.reply && prev.comment === input.comment) return { reply: prev.reply, at: new Date(prev.created_at).toISOString(), duplicate: true };
      throw new SellerRatingError('ALREADY_REPLIED', 409);
    }
    if (now.getTime() >= replyDeadline(new Date(row.created_at)).getTime()) throw new SellerRatingError('REPLY_CLOSED', 409);
    await tx.execute(sql`insert into offer_report_seller_replies(report_id, seller_id, reply, comment, created_at)
      values(${reportId}, ${sellerId}, ${input.reply}, ${input.comment}, ${now})`);
    return { reply: input.reply, at: now.toISOString(), duplicate: false };
  });
}
