import { and, eq, gte, sql } from 'drizzle-orm';
import { getDatabase, type Database } from '../../../db/client';
import { readBuyerActionEventsConfig, type BuyerActionEventsConfig } from '../../buyer-action-events/config';
import { buyerActionEvents } from '../../buyer-action-events/db/buyer-action-events.table';
import { visitOutcomes } from '../../moderation/db/visit-outcomes.table';
import {
  SELLER_FEEDBACK_PERIOD_DAYS,
  type SellerFeedbackPointSummary,
  type SellerFeedbackSummary,
} from '../contracts/seller-feedback-summary.contract';

export type SellerFeedbackLocationRef = {
  id: string;
  name: string;
};

export type FeedbackActionRow = {
  locationId: string;
  action: string;
  channel: string | null;
  count: number;
};

export type FeedbackOutcomeRow = {
  locationId: string;
  outcome: string;
  count: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function feedbackWindowStart(now: Date, periodDays: number = SELLER_FEEDBACK_PERIOD_DAYS): Date {
  return new Date(now.getTime() - periodDays * DAY_MS);
}

// buyer-action-events §3.6: only `organic` counts as real buyer taps; dev/test/synthetic never enter the seller summary.
export function isBuyerActionTrackingActive(config: Pick<BuyerActionEventsConfig, 'origin'>): boolean {
  return config.origin === 'organic';
}

export function assembleFeedbackSummary(input: {
  now: Date;
  periodDays?: number;
  trackingActive: boolean;
  locations: readonly SellerFeedbackLocationRef[];
  actionRows: readonly FeedbackActionRow[];
  outcomeRows: readonly FeedbackOutcomeRow[];
}): SellerFeedbackSummary {
  const periodDays = input.periodDays ?? SELLER_FEEDBACK_PERIOD_DAYS;
  const byLocation = new Map<string, SellerFeedbackPointSummary>();
  const points: SellerFeedbackPointSummary[] = [];

  for (const loc of input.locations) {
    const point: SellerFeedbackPointSummary = {
      locationId: loc.id,
      locationName: loc.name,
      routes: 0,
      contacts: { total: 0, phone: 0, whatsapp: 0, telegram: 0 },
      matched: 0,
      problems: 0,
    };
    byLocation.set(loc.id, point);
    points.push(point);
  }

  for (const row of input.actionRows) {
    const point = byLocation.get(row.locationId);
    if (!point) continue;
    const count = Number(row.count) || 0;
    if (row.action === 'route') {
      point.routes += count;
    } else if (row.action === 'contact') {
      if (row.channel === 'phone') point.contacts.phone += count;
      else if (row.channel === 'whatsapp') point.contacts.whatsapp += count;
      else if (row.channel === 'telegram') point.contacts.telegram += count;
      point.contacts.total = point.contacts.phone + point.contacts.whatsapp + point.contacts.telegram;
    }
  }

  for (const row of input.outcomeRows) {
    const point = byLocation.get(row.locationId);
    if (!point) continue;
    const count = Number(row.count) || 0;
    if (row.outcome === 'matched') point.matched += count;
    else if (row.outcome === 'problem') point.problems += count;
  }

  return {
    periodDays,
    generatedAt: input.now.toISOString(),
    trackingActive: input.trackingActive,
    points,
  };
}

export async function getSellerFeedbackSummary(
  sellerId: string,
  locations: readonly SellerFeedbackLocationRef[],
  options: {
    database?: Database;
    config?: Pick<BuyerActionEventsConfig, 'origin'>;
    now?: () => Date;
    periodDays?: number;
  } = {},
): Promise<SellerFeedbackSummary> {
  const now = (options.now ?? (() => new Date()))();
  const periodDays = options.periodDays ?? SELLER_FEEDBACK_PERIOD_DAYS;
  const config = options.config ?? readBuyerActionEventsConfig();
  const trackingActive = isBuyerActionTrackingActive(config);

  if (locations.length === 0) {
    return assembleFeedbackSummary({
      now,
      periodDays,
      trackingActive,
      locations: [],
      actionRows: [],
      outcomeRows: [],
    });
  }

  const db = options.database ?? getDatabase();
  const since = feedbackWindowStart(now, periodDays);

  const [actionRows, outcomeRows] = await Promise.all([
    db
      .select({
        locationId: buyerActionEvents.locationId,
        action: buyerActionEvents.action,
        channel: buyerActionEvents.channel,
        count: sql<number>`count(*)::int`,
      })
      .from(buyerActionEvents)
      .where(
        and(
          eq(buyerActionEvents.origin, 'organic'),
          eq(buyerActionEvents.sellerId, sellerId),
          gte(buyerActionEvents.occurredAt, since),
        ),
      )
      .groupBy(buyerActionEvents.locationId, buyerActionEvents.action, buyerActionEvents.channel),
    db
      .select({
        locationId: visitOutcomes.locationId,
        outcome: visitOutcomes.outcome,
        count: sql<number>`count(*)::int`,
      })
      .from(visitOutcomes)
      .where(
        and(
          eq(visitOutcomes.sellerId, sellerId),
          gte(visitOutcomes.createdAt, since),
        ),
      )
      .groupBy(visitOutcomes.locationId, visitOutcomes.outcome),
  ]);

  return assembleFeedbackSummary({
    now,
    periodDays,
    trackingActive,
    locations,
    actionRows,
    outcomeRows,
  });
}
