import { describe, expect, it } from 'vitest';
import {
  complaintState,
  complaintsNeedOperator,
  computeSellerRating,
  countedComplaints,
  latestPerWindow,
  RATING_RULES,
  type RatingAnswer,
} from '../../src/modules/seller-rating/domain/seller-rating';

const now = new Date('2026-12-10T12:00:00Z');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(now.getTime() - ms);
let seq = 0;
function answer(over: Partial<RatingAnswer> = {}): RatingAnswer {
  seq += 1;
  return {
    id: `a${String(seq).padStart(4, '0')}`,
    userId: `u${seq}`,
    outcome: 'matched',
    createdAt: ago(DAY),
    serverVisitSignal: true,
    excluded: false,
    held: false,
    reply: null,
    disposition: null,
    closedAt: null,
    ...over,
  };
}

describe('seller rating rules (PO 09.12.2026)', () => {
  it('pins the approved numbers', () => {
    expect(RATING_RULES).toMatchObject({
      dedupWindowDays: 30, ratingWindowDays: 180, minCountToShow: 5, weightWithVisit: 1, weightWithoutVisit: 0.5,
      visitSignalLookbackDays: 14, replyHours: 72, complaintsThreshold: 3, burstThreshold: 5, newAccountsThreshold: 3,
    });
  });

  it('shows «Оценок пока мало» below 5 counted answers and the share from 5', () => {
    const four = [1, 2, 3, 4].map(() => answer());
    expect(computeSellerRating(four, now)).toEqual({ count: 4, matchedCount: 4, sharePercent: null, shown: false });
    const five = [...four, answer({ outcome: 'problem', createdAt: ago(5 * DAY) })];
    expect(computeSellerRating(five, now)).toEqual({ count: 5, matchedCount: 4, sharePercent: 80, shown: true });
  });

  it('weighs answers without a server visit signal at 0.5 (contract example: 81%, 24 answers)', () => {
    const list = [
      ...Array.from({ length: 15 }, () => answer()),
      ...Array.from({ length: 5 }, () => answer({ serverVisitSignal: false })),
      ...Array.from({ length: 4 }, () => answer({ outcome: 'problem', createdAt: ago(10 * DAY) })),
    ];
    expect(computeSellerRating(list, now)).toEqual({ count: 24, matchedCount: 20, sharePercent: 81, shown: true });
  });

  it('keeps one answer per buyer per 30-day window: the latest replaces the earlier ones', () => {
    const a = answer({ userId: 'same', createdAt: ago(20 * DAY), outcome: 'matched' });
    const b = answer({ userId: 'same', createdAt: ago(2 * DAY), outcome: 'problem', reply: { kind: 'fixed', at: ago(DAY) } });
    expect(latestPerWindow([a, b]).map((x) => x.id)).toEqual([b.id]);
    // A new window starts 30 days after the first answer of the previous one.
    const c = answer({ userId: 'other', createdAt: ago(70 * DAY) });
    const d = answer({ userId: 'other', createdAt: ago(45 * DAY) });
    const e = answer({ userId: 'other', createdAt: ago(5 * DAY) });
    expect(latestPerWindow([c, d, e]).map((x) => x.id).sort()).toEqual([d.id, e.id].sort());
  });

  it('counts only the last 180 days', () => {
    const old = answer({ createdAt: ago(181 * DAY) });
    expect(computeSellerRating([old], now).count).toBe(0);
  });

  it('does not count held or excluded answers, and an excluded answer does not replace a valid one', () => {
    const valid = answer({ userId: 'x', createdAt: ago(10 * DAY) });
    const excluded = answer({ userId: 'x', createdAt: ago(2 * DAY), excluded: true });
    expect(computeSellerRating([valid, excluded], now).count).toBe(1);
    expect(computeSellerRating([answer({ held: true })], now).count).toBe(0);
  });

  describe('complaint state (72 hours)', () => {
    it('waits for the reply window, then counts on silence', () => {
      expect(complaintState(answer({ outcome: 'problem', createdAt: ago(71 * HOUR) }), now).kind).toBe('pending');
      const late = complaintState(answer({ outcome: 'problem', createdAt: ago(72 * HOUR) }), now);
      expect(late).toEqual({ kind: 'counted', since: now });
    });

    it('counts at once after «Исправил карточку»', () => {
      const at = ago(HOUR);
      expect(complaintState(answer({ outcome: 'problem', createdAt: ago(2 * HOUR), reply: { kind: 'fixed', at } }), now)).toEqual({ kind: 'counted', since: at });
    });

    it('waits for the operator after «Не согласен» and follows the decision', () => {
      const base = { outcome: 'problem' as const, createdAt: ago(100 * HOUR), reply: { kind: 'disagree' as const, at: ago(90 * HOUR) } };
      expect(complaintState(answer(base), now).kind).toBe('pending');
      expect(complaintState(answer({ ...base, disposition: 'removed', closedAt: ago(HOUR) }), now).kind).toBe('counted');
      expect(complaintState(answer({ ...base, disposition: 'already_removed', closedAt: ago(HOUR) }), now).kind).toBe('counted');
      expect(complaintState(answer({ ...base, disposition: 'no_action', closedAt: ago(HOUR) }), now).kind).toBe('rejected');
      expect(complaintState(answer({ ...base, disposition: 'returned', closedAt: ago(HOUR) }), now).kind).toBe('rejected');
    });

    it('PO 10.12: «Не согласен» against a buyer without a visit signal is rejected without the operator', () => {
      const base = { outcome: 'problem' as const, createdAt: ago(100 * HOUR), reply: { kind: 'disagree' as const, at: ago(90 * HOUR) }, serverVisitSignal: false };
      expect(complaintState(answer(base), now)).toEqual({ kind: 'rejected', automatic: true });
      // The operator can still confirm it by removing the card.
      expect(complaintState(answer({ ...base, disposition: 'removed', closedAt: ago(HOUR) }), now).kind).toBe('counted');
      // Silence still counts after 72 hours, with or without a signal.
      expect(complaintState(answer({ outcome: 'problem', createdAt: ago(100 * HOUR), serverVisitSignal: false }), now).kind).toBe('counted');
    });

    it('a rejected complaint never counts and never replaces an earlier answer of the buyer', () => {
      const earlier = answer({ userId: 'y', createdAt: ago(20 * DAY) });
      const rejected = answer({ userId: 'y', outcome: 'problem', createdAt: ago(10 * DAY), reply: { kind: 'disagree', at: ago(9 * DAY) }, disposition: 'no_action', closedAt: ago(8 * DAY) });
      expect(computeSellerRating([earlier, rejected], now)).toMatchObject({ count: 1, matchedCount: 1 });
    });
  });

  it('counts complaints for the operator threshold over 30 days', () => {
    const list = [
      answer({ outcome: 'problem', createdAt: ago(5 * DAY) }),
      answer({ outcome: 'problem', createdAt: ago(10 * DAY) }),
      answer({ outcome: 'problem', createdAt: ago(31 * DAY) }),
      answer({ outcome: 'problem', createdAt: ago(HOUR) }),
    ];
    expect(countedComplaints(list, now).count).toBe(2);
  });

  it('PO 10.12: the operator sees complaints only from 5, or from 3 with the same reason by different buyers with a visit signal', () => {
    const problem = (over: Partial<RatingAnswer> = {}) => answer({ outcome: 'problem', createdAt: ago(5 * DAY), reason: 'out_of_stock', ...over });
    expect(complaintsNeedOperator([problem(), problem(), problem({ reason: 'price_mismatch' }), problem({ reason: 'other' })], now)).toBeNull();
    expect(complaintsNeedOperator([problem(), problem(), problem()], now)?.count).toBe(3);
    // Same reason but one buyer without a visit signal, or the same buyer twice: not enough.
    expect(complaintsNeedOperator([problem(), problem(), problem({ serverVisitSignal: false })], now)).toBeNull();
    expect(complaintsNeedOperator([problem({ userId: 'same' }), problem({ userId: 'same', createdAt: ago(6 * DAY) }), problem()], now)).toBeNull();
    expect(complaintsNeedOperator(['a', 'b', 'c', 'd', 'e'].map((r) => problem({ reason: r, serverVisitSignal: false })), now)?.count).toBe(5);
  });
});
