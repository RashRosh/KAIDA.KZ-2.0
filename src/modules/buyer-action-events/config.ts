// buyer-action-events configuration (docs/slices/buyer-action-events §3.6–§3.8).
export type BuyerActionEventsOrigin = 'organic' | 'dev' | 'test' | 'synthetic';

export type BuyerActionEventsConfig = {
  // `dev` unless the environment says otherwise; `organic` ONLY by explicit configuration of the real environment, after the
  // daily purge is scheduled and verified and anti-abuse is decided; `synthetic` is never configurable (test helper only).
  origin: Exclude<BuyerActionEventsOrigin, 'synthetic'>;
  retentionDays: number;
  // An additional bound on how long the endpoint waits for the write.
  writeBudgetMs: number;
  // Unfinished writes allowed at once; the slot is held until the underlying operation settles.
  maxPendingWrites: number;
};

function positiveInteger(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function readBuyerActionEventsConfig(env: Record<string, string | undefined> = process.env): BuyerActionEventsConfig {
  const raw = env.BUYER_ACTION_EVENTS_ORIGIN;
  const origin = raw === 'organic' || raw === 'test' ? raw : 'dev';
  return {
    origin,
    retentionDays: positiveInteger(env.BUYER_ACTION_EVENTS_RETENTION_DAYS, 90, 1, 3650),
    writeBudgetMs: positiveInteger(env.BUYER_ACTION_EVENTS_WRITE_BUDGET_MS, 250, 20, 5000),
    maxPendingWrites: positiveInteger(env.BUYER_ACTION_EVENTS_MAX_PENDING_WRITES, 3, 1, 50),
  };
}
