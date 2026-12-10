// seller-rating (docs/slices/seller-rating §3.2–§3.5, PO decisions 09.12.2026): pure counting rules. All thresholds live here.

export const RATING_RULES = {
  // Q1: one counted answer per buyer and seller in this window; the latest answer in the window replaces earlier ones.
  dedupWindowDays: 30,
  // Q1: the rating covers answers from the last 180 days.
  ratingWindowDays: 180,
  // Q2: the share is shown only from this many counted answers.
  minCountToShow: 5,
  // Q3: weight of an answer with and without a server visit signal; the signal looks back this many days.
  weightWithVisit: 1,
  weightWithoutVisit: 0.5,
  visitSignalLookbackDays: 14,
  // Q4: the seller may reply to a complaint for this many hours before it counts.
  replyHours: 72,
  // Q5 as amended by PO 10.12 («автоправила сейчас»): from 3 counted complaints in 30 days the seller is told to check
  // the cards; the operator sees the seller only from 5, or from 3 with the same reason by different buyers with a visit signal.
  complaintsThreshold: 3,
  complaintsOperatorThreshold: 5,
  complaintsSameReasonThreshold: 3,
  complaintsWindowDays: 30,
  // An anomaly hold ends by itself after this many days: a held answer then counts only if its buyer looks real
  // (visit signal, or verified answers to another seller); otherwise it keeps weight 0. The operator sees repeats only.
  holdMaturityDays: 14,
  anomalyRepeatLookbackDays: 180,
  burstThreshold: 5,
  newAccountsThreshold: 3,
  anomalyWindowHours: 24,
  newAccountAgeHours: 24,
} as const;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export type SellerReply = { kind: 'fixed' | 'disagree'; at: Date };
export type OperatorDisposition = 'removed' | 'already_removed' | 'returned' | 'no_action';

export type RatingAnswer = {
  id: string;
  userId: string;
  outcome: 'matched' | 'problem';
  createdAt: Date;
  serverVisitSignal: boolean;
  // Operator excluded this answer from the rating (exclusion record).
  excluded: boolean;
  // Held by an anomaly record that the operator has not resolved yet.
  held: boolean;
  // For a problem: the complaint reason, the seller reply and the operator decision on the complaint.
  reason?: string | null;
  reply: SellerReply | null;
  disposition: OperatorDisposition | null;
  closedAt: Date | null;
};

export type ComplaintState =
  // still within the reply window, or disputed and waiting for the operator
  | { kind: 'pending'; deadline: Date; disputed: boolean }
  // counts from this moment
  | { kind: 'counted'; since: Date }
  // the operator kept the card after a dispute, or the seller disputed a complaint without a visit signal: never counts
  | { kind: 'rejected'; automatic: boolean };

export function replyDeadline(createdAt: Date): Date {
  return new Date(createdAt.getTime() + RATING_RULES.replyHours * HOUR_MS);
}

// §3.4: «Исправил» counts at once; «Не согласен» waits for the operator; silence counts after 72 hours.
export function complaintState(answer: Pick<RatingAnswer, 'createdAt' | 'reply' | 'disposition' | 'closedAt' | 'serverVisitSignal'>, now: Date): ComplaintState {
  const deadline = replyDeadline(answer.createdAt);
  if (answer.reply?.kind === 'fixed') return { kind: 'counted', since: answer.reply.at };
  if (answer.reply?.kind === 'disagree') {
    if (answer.disposition === 'removed' || answer.disposition === 'already_removed') return { kind: 'counted', since: answer.closedAt! };
    // PO 10.12: a dispute against a buyer without a route or contact tap does not need the operator to stay out of the rating.
    if (!answer.serverVisitSignal) return { kind: 'rejected', automatic: true };
    if (answer.disposition === null || answer.closedAt === null) return { kind: 'pending', deadline, disputed: true };
    return { kind: 'rejected', automatic: false };
  }
  if (now.getTime() >= deadline.getTime()) return { kind: 'counted', since: deadline };
  return { kind: 'pending', deadline, disputed: false };
}

export function answerWeight(serverVisitSignal: boolean): number {
  return serverVisitSignal ? RATING_RULES.weightWithVisit : RATING_RULES.weightWithoutVisit;
}

// §3.2 п.3: per buyer, windows start at the first answer and last 30 days; the latest answer of each window is the one kept.
export function latestPerWindow<T extends Pick<RatingAnswer, 'userId' | 'createdAt' | 'id'>>(answers: readonly T[]): T[] {
  const byUser = new Map<string, T[]>();
  for (const answer of answers) {
    const list = byUser.get(answer.userId) ?? [];
    list.push(answer);
    byUser.set(answer.userId, list);
  }
  const kept: T[] = [];
  for (const list of byUser.values()) {
    list.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    let windowStart: number | null = null;
    let latest: T | null = null;
    for (const answer of list) {
      const t = answer.createdAt.getTime();
      if (windowStart === null || t - windowStart >= RATING_RULES.dedupWindowDays * DAY_MS) {
        if (latest) kept.push(latest);
        windowStart = t;
      }
      latest = answer;
    }
    if (latest) kept.push(latest);
  }
  return kept;
}

export type SellerRating = {
  // counted answers (not weighted)
  count: number;
  matchedCount: number;
  // weighted share of «Всё совпало», 0–100, rounded; null while count < minCountToShow
  sharePercent: number | null;
  shown: boolean;
};

export function isCounted(answer: RatingAnswer, now: Date): boolean {
  if (answer.excluded || answer.held) return false;
  if (answer.outcome === 'matched') return true;
  return complaintState(answer, now).kind === 'counted';
}

// §3.2–§3.3. `answers` are verified answers of one seller, already without the seller's own answers.
export function computeSellerRating(answers: readonly RatingAnswer[], now: Date): SellerRating {
  const windowStart = now.getTime() - RATING_RULES.ratingWindowDays * DAY_MS;
  // Excluded and operator-rejected answers are removed before the per-buyer window: they never replace a valid answer.
  const valid = answers.filter((a) => !a.excluded && !(a.outcome === 'problem' && complaintState(a, now).kind === 'rejected'));
  const kept = latestPerWindow(valid).filter((a) => a.createdAt.getTime() >= windowStart && a.createdAt.getTime() <= now.getTime());
  const counted = kept.filter((a) => isCounted(a, now));
  let matchedWeight = 0;
  let totalWeight = 0;
  let matchedCount = 0;
  for (const answer of counted) {
    const weight = answerWeight(answer.serverVisitSignal);
    totalWeight += weight;
    if (answer.outcome === 'matched') {
      matchedWeight += weight;
      matchedCount += 1;
    }
  }
  const shown = counted.length >= RATING_RULES.minCountToShow;
  return {
    count: counted.length,
    matchedCount,
    sharePercent: shown && totalWeight > 0 ? Math.round((matchedWeight / totalWeight) * 100) : null,
    shown,
  };
}

// §3.5 п.2: counted complaints in the last 30 days, with the newest «counted since» moment.
export function countedComplaints(answers: readonly RatingAnswer[], now: Date): { count: number; newestSince: Date | null } {
  const from = now.getTime() - RATING_RULES.complaintsWindowDays * DAY_MS;
  let count = 0;
  let newest: Date | null = null;
  for (const answer of answers) {
    if (answer.outcome !== 'problem' || answer.excluded || answer.held) continue;
    if (answer.createdAt.getTime() < from) continue;
    const state = complaintState(answer, now);
    if (state.kind !== 'counted') continue;
    count += 1;
    if (!newest || state.since.getTime() > newest.getTime()) newest = state.since;
  }
  return { count, newestSince: newest };
}

// PO 10.12: the operator sees a complaints record only from 5 counted complaints in 30 days, or from 3 counted complaints
// with the same reason by different buyers who all have a visit signal. Below that the seller is only told to check the cards.
export function complaintsNeedOperator(answers: readonly RatingAnswer[], now: Date): { count: number; newestSince: Date | null } | null {
  const from = now.getTime() - RATING_RULES.complaintsWindowDays * DAY_MS;
  const counted: { answer: RatingAnswer; since: Date }[] = [];
  for (const answer of answers) {
    if (answer.outcome !== 'problem' || answer.excluded || answer.held || answer.createdAt.getTime() < from) continue;
    const state = complaintState(answer, now);
    if (state.kind === 'counted') counted.push({ answer, since: state.since });
  }
  const newestSince = counted.reduce<Date | null>((m, c) => (!m || c.since > m ? c.since : m), null);
  if (counted.length >= RATING_RULES.complaintsOperatorThreshold) return { count: counted.length, newestSince };
  const buyersByReason = new Map<string, Set<string>>();
  for (const { answer } of counted) {
    if (!answer.serverVisitSignal || !answer.reason) continue;
    const set = buyersByReason.get(answer.reason) ?? new Set<string>();
    set.add(answer.userId);
    buyersByReason.set(answer.reason, set);
  }
  for (const set of buyersByReason.values()) {
    if (set.size >= RATING_RULES.complaintsSameReasonThreshold) return { count: counted.length, newestSince };
  }
  return null;
}
