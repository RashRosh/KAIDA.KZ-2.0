import { describe, expect, it } from 'vitest';
import {
  assembleFeedbackSummary,
  feedbackWindowStart,
  isBuyerActionTrackingActive,
} from '../../src/modules/seller-feedback/application/seller-feedback-summary';
import { SELLER_FEEDBACK_PERIOD_DAYS } from '../../src/modules/seller-feedback/contracts/seller-feedback-summary.contract';

describe('seller-feedback-summary (P2-18)', () => {
  it('computes a rolling 7-day window start from now', () => {
    const now = new Date('2026-12-01T15:30:00.000Z');
    const start = feedbackWindowStart(now);
    expect(SELLER_FEEDBACK_PERIOD_DAYS).toBe(7);
    expect(start.toISOString()).toBe('2026-11-24T15:30:00.000Z');
  });

  it('marks tracking active only when buyer action events origin is organic', () => {
    expect(isBuyerActionTrackingActive({ origin: 'organic' })).toBe(true);
    expect(isBuyerActionTrackingActive({ origin: 'dev' })).toBe(false);
    expect(isBuyerActionTrackingActive({ origin: 'test' })).toBe(false);
  });

  it('assembles per-point counts without mixing points and preserves seller location order', () => {
    const now = new Date('2026-12-01T12:00:00.000Z');
    const summary = assembleFeedbackSummary({
      now,
      trackingActive: true,
      locations: [
        { id: 'loc-1', name: 'Павильон 12' },
        { id: 'loc-2', name: 'Лоток 4' },
        { id: 'loc-3', name: 'Дом. точка' },
      ],
      actionRows: [
        { locationId: 'loc-1', action: 'route', channel: null, count: 12 },
        { locationId: 'loc-1', action: 'contact', channel: 'phone', count: 3 },
        { locationId: 'loc-1', action: 'contact', channel: 'whatsapp', count: 2 },
        { locationId: 'loc-2', action: 'contact', channel: 'telegram', count: 1 },
        // Orphan or other location must never leak into seller points
        { locationId: 'loc-other', action: 'route', channel: null, count: 99 },
      ],
      outcomeRows: [
        { locationId: 'loc-1', outcome: 'matched', count: 4 },
        { locationId: 'loc-1', outcome: 'problem', count: 1 },
        { locationId: 'loc-2', outcome: 'matched', count: 2 },
        { locationId: 'loc-other', outcome: 'problem', count: 50 },
      ],
    });

    expect(summary).toEqual({
      periodDays: 7,
      generatedAt: '2026-12-01T12:00:00.000Z',
      trackingActive: true,
      points: [
        {
          locationId: 'loc-1',
          locationName: 'Павильон 12',
          routes: 12,
          contacts: { total: 5, phone: 3, whatsapp: 2, telegram: 0 },
          matched: 4,
          problems: 1,
        },
        {
          locationId: 'loc-2',
          locationName: 'Лоток 4',
          routes: 0,
          contacts: { total: 1, phone: 0, whatsapp: 0, telegram: 1 },
          matched: 2,
          problems: 0,
        },
        {
          locationId: 'loc-3',
          locationName: 'Дом. точка',
          routes: 0,
          contacts: { total: 0, phone: 0, whatsapp: 0, telegram: 0 },
          matched: 0,
          problems: 0,
        },
      ],
    });
  });

  it('returns an empty points list when the seller has no locations', () => {
    const summary = assembleFeedbackSummary({
      now: new Date('2026-12-01T12:00:00.000Z'),
      trackingActive: false,
      locations: [],
      actionRows: [],
      outcomeRows: [],
    });

    expect(summary).toEqual({
      periodDays: 7,
      generatedAt: '2026-12-01T12:00:00.000Z',
      trackingActive: false,
      points: [],
    });
  });
});
