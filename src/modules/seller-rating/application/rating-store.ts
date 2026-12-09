import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import {
  computeSellerRating,
  RATING_RULES,
  type OperatorDisposition,
  type RatingAnswer,
  type SellerRating,
} from '../domain/seller-rating';

type Db = Pick<Database, 'execute'>;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// §3.3 Q3: a tap on «Маршрут» or a contact of any Offer of this seller by the same browser in the last 14 days.
export async function hasServerVisitSignal(db: Db, sellerId: string, visitorKeyHashes: readonly string[], now: Date): Promise<boolean> {
  const keys = [...new Set(visitorKeyHashes)];
  if (keys.length === 0) return false;
  const from = new Date(Math.floor((now.getTime() - RATING_RULES.visitSignalLookbackDays * DAY_MS) / HOUR_MS) * HOUR_MS);
  const result = await db.execute<{ hit: boolean }>(sql`select exists(
    select 1 from buyer_action_events
    where seller_id=${sellerId} and visitor_key_hash in (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})
      and occurred_at >= ${from} and occurred_at <= ${now}) as hit`);
  return Boolean(result.rows[0]?.hit);
}

async function openFlag(db: Db, sellerId: string, kind: 'burst' | 'new_accounts', now: Date): Promise<string> {
  await db.execute(sql`insert into seller_rating_flags(seller_id, kind, created_at) values(${sellerId}, ${kind}, ${now})
    on conflict (seller_id, kind) where resolved_at is null do nothing`);
  const flag = await db.execute<{ id: string }>(sql`select id from seller_rating_flags where seller_id=${sellerId} and kind=${kind} and resolved_at is null`);
  return flag.rows[0]!.id;
}

// §3.5 п.3: after a verified answer is written, open an anomaly record when a threshold is reached and hold the answers it
// covers. Called inside the submission transaction; the seller's own answers never reach here.
export async function applyAnomalyHolds(db: Db, input: { outcomeId: string; sellerId: string; ownerUserId: string | null; now: Date }) {
  const { outcomeId, sellerId, ownerUserId, now } = input;
  const since = new Date(now.getTime() - RATING_RULES.anomalyWindowHours * HOUR_MS);
  const notOwner = ownerUserId ? sql`and v.reporter_user_id <> ${ownerUserId}` : sql``;
  // Serialize anomaly decisions per seller.
  await db.execute(sql`select id from sellers where id=${sellerId} for no key update`);
  // PO 10.12: an anomaly record nobody resolved ends by itself after 14 days (see `heldSql`).
  await db.execute(sql`update seller_rating_flags set resolved_at=${now}, resolution='expired'
    where seller_id=${sellerId} and kind <> 'complaints' and resolved_at is null
      and created_at <= ${new Date(now.getTime() - RATING_RULES.holdMaturityDays * DAY_MS)}`);

  const openBurst = await db.execute<{ id: string }>(sql`select id from seller_rating_flags where seller_id=${sellerId} and kind='burst' and resolved_at is null`);
  if (openBurst.rows[0]) {
    await db.execute(sql`update visit_outcomes set rating_hold_flag_id=${openBurst.rows[0].id} where id=${outcomeId} and rating_hold_flag_id is null`);
  } else {
    const recent = await db.execute<{ n: number }>(sql`select count(*)::int as n from visit_outcomes v
      where v.seller_id=${sellerId} and v.is_verified and v.created_at > ${since} and v.created_at <= ${now} ${notOwner}
        and not exists(select 1 from visit_outcome_rating_exclusions e where e.outcome_id=v.id)`);
    if (recent.rows[0]!.n >= RATING_RULES.burstThreshold) {
      const flagId = await openFlag(db, sellerId, 'burst', now);
      await db.execute(sql`update visit_outcomes v set rating_hold_flag_id=${flagId}
        where v.seller_id=${sellerId} and v.is_verified and v.created_at > ${since} and v.created_at <= ${now} ${notOwner}
          and v.rating_hold_flag_id is null`);
    }
  }

  const newAccount = sql`exists(select 1 from users u where u.id=v.reporter_user_id and u.created_at > v.created_at - make_interval(hours => ${RATING_RULES.newAccountAgeHours}))`;
  const isNew = await db.execute<{ hit: boolean }>(sql`select ${newAccount} as hit from visit_outcomes v where v.id=${outcomeId}`);
  if (!isNew.rows[0]?.hit) return;
  const openNew = await db.execute<{ id: string }>(sql`select id from seller_rating_flags where seller_id=${sellerId} and kind='new_accounts' and resolved_at is null`);
  if (openNew.rows[0]) {
    await db.execute(sql`update visit_outcomes set rating_hold_flag_id=${openNew.rows[0].id} where id=${outcomeId} and rating_hold_flag_id is null`);
    return;
  }
  const fresh = await db.execute<{ n: number }>(sql`select count(*)::int as n from visit_outcomes v
    where v.seller_id=${sellerId} and v.is_verified and v.created_at > ${since} and v.created_at <= ${now} ${notOwner} and ${newAccount}`);
  if (fresh.rows[0]!.n >= RATING_RULES.newAccountsThreshold) {
    const flagId = await openFlag(db, sellerId, 'new_accounts', now);
    await db.execute(sql`update visit_outcomes v set rating_hold_flag_id=${flagId}
      where v.seller_id=${sellerId} and v.is_verified and v.created_at > ${since} and v.created_at <= ${now} ${notOwner}
        and ${newAccount} and v.rating_hold_flag_id is null`);
  }
}

// PO 10.12: an answer under an anomaly record stays out (weight 0) while the record is open and younger than 14 days, or
// after it expired by itself. From 14 days after the answer it counts if the buyer looks real: a server visit signal, or
// verified answers to another seller. An operator decision («учитывать» / «не учитывать») always wins.
function heldSql(now: Date) {
  const mature = new Date(now.getTime() - RATING_RULES.holdMaturityDays * DAY_MS);
  return sql`(f.id is not null and (f.resolved_at is null or f.resolution='expired') and not (
    v.created_at <= ${mature} and (v.server_visit_signal or exists(select 1 from visit_outcomes w
      where w.reporter_user_id=v.reporter_user_id and w.is_verified and w.seller_id<>v.seller_id and w.created_at <= ${now}))))`;
}

type AnswerRow = {
  id: string; reporter_user_id: string; outcome: 'matched' | 'problem'; created_at: Date; server_visit_signal: boolean;
  excluded: boolean; held: boolean; reason: string | null; reply: 'fixed' | 'disagree' | null; reply_at: Date | null;
  disposition: OperatorDisposition | null; closed_at: Date | null;
};

// Verified answers of one seller that can still matter (rating window plus one dedup window), without the seller's own.
export async function loadRatingAnswers(db: Db, sellerId: string, now: Date): Promise<RatingAnswer[]> {
  const from = new Date(now.getTime() - (RATING_RULES.ratingWindowDays + RATING_RULES.dedupWindowDays) * DAY_MS);
  const result = await db.execute<AnswerRow>(sql`
    select v.id, v.reporter_user_id, v.outcome, v.created_at, v.server_visit_signal,
      exists(select 1 from visit_outcome_rating_exclusions e where e.outcome_id=v.id) as excluded,
      coalesce(${heldSql(now)}, false) as held, v.reason,
      r.reply, r.created_at as reply_at, o.disposition, o.closed_at
    from visit_outcomes v
    join sellers s on s.id=v.seller_id
    left join seller_rating_flags f on f.id=v.rating_hold_flag_id
    left join offer_report_seller_replies r on r.report_id=v.report_id
    left join offer_reports o on o.id=v.report_id
    where v.seller_id=${sellerId} and v.is_verified and v.created_at >= ${from} and v.created_at <= ${now}
      and (s.owner_user_id is null or v.reporter_user_id <> s.owner_user_id)
    order by v.created_at, v.id`);
  return result.rows.map((row) => ({
    id: row.id,
    userId: row.reporter_user_id,
    outcome: row.outcome,
    createdAt: new Date(row.created_at),
    serverVisitSignal: row.server_visit_signal,
    excluded: row.excluded,
    held: row.held,
    reason: row.reason,
    reply: row.reply ? { kind: row.reply, at: new Date(row.reply_at!) } : null,
    disposition: row.disposition,
    closedAt: row.closed_at ? new Date(row.closed_at) : null,
  }));
}

export async function sellerRatingOf(db: Db, sellerId: string, now: Date): Promise<SellerRating> {
  return computeSellerRating(await loadRatingAnswers(db, sellerId, now), now);
}
