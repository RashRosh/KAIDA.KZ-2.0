import { and, eq, sql } from 'drizzle-orm';
import { getDatabase, type Database } from '../../../db/client';
import { readOfferValidityPeriodHours } from '../../offers/config/offer-lifecycle.config';
import { offers } from '../../offers/db/offers.table';
import { calculateOfferCutoff } from '../../offers/lifecycle/offer-lifecycle';
import { buyerVisibleOffersPredicate } from '../../offers/visibility/buyer-offer-visibility';
import { sellers } from '../../sellers/db/sellers.table';
import { readBuyerActionEventsConfig, type BuyerActionEventsConfig } from '../config';
import type { BuyerActionEvent } from '../contracts/buyer-action-event.contract';
import { buyerActionEvents } from '../db/buyer-action-events.table';

// buyer-action-events (docs/slices/buyer-action-events §3.5–§3.7): a best-effort, bounded write of one buyer tap. Never throws;
// no queue, no retry, no idempotency (a lost tap is lost, a repeat after the client window is a second event).

export type RecordBuyerActionStatus =
  | 'written'
  // the Offer is unknown or not visible to buyers
  | 'not_found'
  // the tap came from the Seller who owns the Offer
  | 'owner'
  // the budget ran out before the write settled (it may still finish)
  | 'pending'
  // too many unfinished writes: dropped
  | 'skipped'
  | 'failed';

let unfinishedWrites = 0;
export function unfinishedBuyerActionEventWrites(): number {
  return unfinishedWrites;
}

// The log line carries no body, no Offer and no error details.
function logFailure() {
  console.error('Buyer action event failed');
}

type WriteOutcome = 'written' | 'not_found' | 'owner';

async function runBounded(
  write: () => Promise<WriteOutcome>,
  budgetMs: number,
  maxUnfinished: number,
): Promise<RecordBuyerActionStatus> {
  if (unfinishedWrites >= maxUnfinished) return 'skipped';
  unfinishedWrites += 1;
  let settled: Promise<WriteOutcome | 'failed'>;
  try {
    settled = write().catch(() => { logFailure(); return 'failed' as const; });
  } catch {
    unfinishedWrites -= 1;
    logFailure();
    return 'failed';
  }
  // `Promise.race` does not cancel the write: the slot is held until it settles, and a late failure is already handled above.
  const done = settled.finally(() => { unfinishedWrites -= 1; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<'pending'>((resolve) => { timer = setTimeout(() => resolve('pending'), budgetMs); });
  try {
    return await Promise.race([done, budget]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function hourStart(now: Date): Date {
  return new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
}

export async function recordBuyerActionEvent(
  offerId: string,
  event: BuyerActionEvent,
  options: {
    // The signed-in user, if any — read to leave out the Seller's own taps; the user id itself is never stored.
    resolveUserId?: () => Promise<string | null>;
    // seller-rating §3.6: when set (visit outcomes enabled), the tap keeps an anonymous visitor key — the account key for a
    // signed-in buyer, otherwise this browser key — only to derive the server visit signal of a later answer.
    guestKeyHash?: string | null;
    database?: Database;
    config?: BuyerActionEventsConfig;
    now?: () => Date;
    validityPeriodHours?: number;
    testModeActive?: boolean;
  } = {},
): Promise<RecordBuyerActionStatus> {
  if (options.testModeActive === true) return 'skipped';
  try {
    const config = options.config ?? readBuyerActionEventsConfig();
    const db = options.database ?? getDatabase();
    const now = (options.now ?? (() => new Date()))();
    const cutoff = calculateOfferCutoff(now, options.validityPeriodHours ?? readOfferValidityPeriodHours());
    return await runBounded(async () => {
      const userId = options.resolveUserId ? await options.resolveUserId() : null;
      return db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('statement_timeout', ${String(config.writeBudgetMs)}, true)`);
        await tx.execute(sql`select set_config('lock_timeout', ${String(config.writeBudgetMs)}, true)`);
        await tx.execute(sql`select set_config('idle_in_transaction_session_timeout', ${String(Math.max(1000, config.writeBudgetMs * 4))}, true)`);
        const [offer] = await tx.select({ locationId: offers.locationId, sellerId: offers.sellerId, ownerUserId: sellers.ownerUserId })
          .from(offers)
          .innerJoin(sellers, eq(sellers.id, offers.sellerId))
          .where(and(eq(offers.id, offerId), buyerVisibleOffersPredicate(cutoff)))
          .limit(1);
        if (!offer) return 'not_found';
        if (userId !== null && offer.ownerUserId === userId) return 'owner';
        await tx.insert(buyerActionEvents).values({
          occurredAt: hourStart(now),
          offerId,
          locationId: offer.locationId,
          sellerId: offer.sellerId,
          action: event.action,
          channel: event.action === 'contact' ? event.channel : null,
          surface: event.surface,
          origin: config.origin,
          // seller-rating §3.6 / buyer-action-events §3.2: only the anonymous browser key, never an account-derived key.
          visitorKeyHash: options.guestKeyHash ?? null,
        });
        return 'written';
      });
    }, config.writeBudgetMs, config.maxPendingWrites);
  } catch {
    logFailure();
    return 'failed';
  }
}
