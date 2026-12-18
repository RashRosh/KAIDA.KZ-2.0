import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { OfferChangedError } from '../../seller-input/contracts/seller-change-set.contract';
import { findActiveRemovals } from './moderation.repository';

// All card confirmation/removal/return/report decisions take this lock BEFORE Offer locks.
// It also covers inserting another point into an existing card (a row lock cannot cover a new row).
export async function lockCards(db: Pick<Database, 'execute'>, cardIds: string[]) {
  for (const id of [...new Set(cardIds)].sort()) await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`moderation-card:${id}`}, 0))`);
}

// Closes the F-1 window between insertRemoval (clock_timestamp()) and COMMIT:
// reads active removals before taking lockCards, then re-reads under the lock.
// If any touched card gained or replaced an active removal while waiting, the proposal is stale and refused.
export async function lockCardsForProposal(
  db: Pick<Database, 'select' | 'insert' | 'update' | 'execute'>,
  cardIds: string[],
): Promise<void> {
  const uniqueCardIds = [...new Set(cardIds)].sort();
  if (uniqueCardIds.length === 0) return;
  const removedBefore = await findActiveRemovals(db, uniqueCardIds);
  await lockCards(db, uniqueCardIds);
  const removedAfter = await findActiveRemovals(db, uniqueCardIds);
  for (const [cardId, after] of removedAfter) {
    if (removedBefore.get(cardId)?.id !== after.id) throw new OfferChangedError();
  }
}
