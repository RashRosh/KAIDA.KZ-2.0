import { sql } from 'drizzle-orm';
import { getDatabase, type Database } from '../../../db/client';
import { complaintsNeedOperator, computeSellerRating, countedComplaints, RATING_RULES } from '../domain/seller-rating';
import {
  SellerRatingError,
  type OperatorHeldAnswer,
  type OperatorRatingFlag,
  type ResolveRatingFlag,
} from '../contracts/seller-rating.contract';
import { loadRatingAnswers } from './rating-store';

type Dependencies = { database?: Database; clock?: () => Date };
type Db = Pick<Database, 'execute'>;
const DAY_MS = 86_400_000;

async function sellerName(db: Db, sellerId: string): Promise<string> {
  const result = await db.execute<{ display_name: string }>(sql`select display_name from sellers where id=${sellerId}`);
  return result.rows[0]?.display_name ?? '';
}

// §3.5 п.2 as amended by PO 10.12: an open complaints record exists while the seller reaches the operator threshold
// (`complaintsNeedOperator`) and no operator review happened after the newest counted complaint started to count.
// It is derived, not stored, until the operator marks it reviewed.
async function complaintsFlag(db: Db, sellerId: string, now: Date): Promise<{ at: Date; count: number } | null> {
  const answers = await loadRatingAnswers(db, sellerId, now);
  const need = complaintsNeedOperator(answers, now);
  if (!need?.newestSince) return null;
  const { count, newestSince } = need;
  const reviewed = await db.execute<{ hit: boolean }>(sql`select exists(select 1 from seller_rating_flags
    where seller_id=${sellerId} and kind='complaints' and resolved_at >= ${newestSince}) as hit`);
  return reviewed.rows[0]?.hit ? null : { at: newestSince, count };
}

export async function listRatingFlags(deps: Dependencies = {}): Promise<OperatorRatingFlag[]> {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? (() => new Date()))();
  const flags: OperatorRatingFlag[] = [];

  // PO 10.12: the operator sees an anomaly record only while it is younger than 14 days and only when the seller already
  // had another anomaly record in the 180 days before it; a first one settles by itself (see rating-store `heldSql`).
  const open = await db.execute<{ id: string; seller_id: string; kind: 'burst' | 'new_accounts'; created_at: Date }>(sql`
    select f.id, f.seller_id, f.kind, f.created_at from seller_rating_flags f
    where f.resolved_at is null and f.kind <> 'complaints'
      and f.created_at > ${new Date(now.getTime() - RATING_RULES.holdMaturityDays * DAY_MS)}
      and exists(select 1 from seller_rating_flags g where g.seller_id=f.seller_id and g.kind <> 'complaints' and g.id <> f.id
        and g.created_at < f.created_at and g.created_at >= f.created_at - make_interval(days => ${RATING_RULES.anomalyRepeatLookbackDays}))
    order by f.created_at, f.id`);
  for (const flag of open.rows) {
    const held = await db.execute<{ id: string; created_at: Date; outcome: 'matched' | 'problem'; server_visit_signal: boolean; new_account: boolean }>(sql`
      select v.id, v.created_at, v.outcome, v.server_visit_signal,
        exists(select 1 from users u where u.id=v.reporter_user_id and u.created_at > v.created_at - make_interval(hours => ${RATING_RULES.newAccountAgeHours})) as new_account
      from visit_outcomes v where v.rating_hold_flag_id=${flag.id} order by v.created_at, v.id`);
    const answers = await loadRatingAnswers(db, flag.seller_id, now);
    flags.push({
      sellerId: flag.seller_id,
      sellerName: await sellerName(db, flag.seller_id),
      kind: flag.kind,
      at: new Date(flag.created_at).toISOString(),
      complaints: countedComplaints(answers, now).count,
      held: held.rows.map((r): OperatorHeldAnswer => ({
        id: r.id, at: new Date(r.created_at).toISOString(), outcome: r.outcome, serverVisitSignal: r.server_visit_signal, newAccount: r.new_account,
      })),
      rating: computeSellerRating(answers, now),
    });
  }

  const candidates = await db.execute<{ seller_id: string }>(sql`select distinct seller_id from visit_outcomes
    where is_verified and outcome='problem' and created_at >= ${new Date(now.getTime() - RATING_RULES.complaintsWindowDays * DAY_MS)}`);
  for (const { seller_id: sellerId } of candidates.rows) {
    const flag = await complaintsFlag(db, sellerId, now);
    if (!flag) continue;
    const answers = await loadRatingAnswers(db, sellerId, now);
    flags.push({
      sellerId, sellerName: await sellerName(db, sellerId), kind: 'complaints', at: flag.at.toISOString(),
      complaints: flag.count, held: [], rating: computeSellerRating(answers, now),
    });
  }
  return flags;
}

export async function resolveRatingFlag(operatorId: string, input: ResolveRatingFlag, deps: Dependencies = {}) {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? (() => new Date()))();
  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from sellers where id=${input.sellerId} for no key update`);
    if (input.kind === 'complaints') {
      if (!await complaintsFlag(tx, input.sellerId, now)) throw new SellerRatingError('FLAG_NOT_OPEN', 409);
      await tx.execute(sql`insert into seller_rating_flags(seller_id, kind, created_at, resolved_at, resolved_by_user_id, resolution, rationale)
        values(${input.sellerId}, 'complaints', ${now}, ${now}, ${operatorId}, 'reviewed', ${input.rationale || null})`);
      return;
    }
    const flag = await tx.execute<{ id: string }>(sql`select id from seller_rating_flags
      where seller_id=${input.sellerId} and kind=${input.kind} and resolved_at is null for update`);
    const flagId = flag.rows[0]?.id;
    if (!flagId) throw new SellerRatingError('FLAG_NOT_OPEN', 409);
    if (input.resolution === 'exclude') {
      await tx.execute(sql`insert into visit_outcome_rating_exclusions(outcome_id, operator_user_id, flag_id, rationale, created_at)
        select v.id, ${operatorId}, ${flagId}, ${input.rationale}, ${now} from visit_outcomes v where v.rating_hold_flag_id=${flagId}
        on conflict (outcome_id) do nothing`);
    }
    await tx.execute(sql`update seller_rating_flags set resolved_at=${now}, resolved_by_user_id=${operatorId}, resolution=${input.resolution},
      rationale=${input.rationale || null} where id=${flagId}`);
  });
}

// §3.5: «Не учитывать в рейтинге» for the verified answer behind one complaint.
export async function excludeComplaintFromRating(operatorId: string, reportId: string, rationale: string, deps: Dependencies = {}) {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? (() => new Date()))();
  await db.transaction(async (tx) => {
    const outcome = await tx.execute<{ id: string }>(sql`select id from visit_outcomes where report_id=${reportId} and is_verified order by created_at limit 1`);
    const outcomeId = outcome.rows[0]?.id;
    if (!outcomeId) throw new SellerRatingError('NOT_COUNTABLE', 409);
    const inserted = await tx.execute(sql`insert into visit_outcome_rating_exclusions(outcome_id, operator_user_id, rationale, created_at)
      values(${outcomeId}, ${operatorId}, ${rationale}, ${now}) on conflict (outcome_id) do nothing`);
    if (inserted.rowCount === 0) throw new SellerRatingError('ALREADY_EXCLUDED', 409);
  });
}
