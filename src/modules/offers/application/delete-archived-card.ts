import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { CardRemovedByOperatorError } from '../../moderation/contracts/moderation.contract';
import { lockCards } from '../../moderation/infrastructure/card-lock';
import { findActiveRemovals } from '../../moderation/infrastructure/moderation.repository';
import { OfferChangedError, OfferNotFoundError, SellerRequiredError } from '../../seller-input/contracts/seller-change-set.contract';
import { findSellerByOwner } from '../../sellers/infrastructure/sellers.repository';
import { readActualityPolicy } from '../actuality/actuality';
import { cardArchive, readArchiveRetentionHours } from '../archive/archive';
import type { OfferDeletedReason } from '../db/offers.table';
import { applyOfferSoftDeletion, lockCardOffersIncludingDeleted } from '../infrastructure/offers.repository';
import { systemClock, type Clock } from '../lifecycle/offer-lifecycle';

// seller-archive §4.5–§4.6 (D-1 = A): «Удалить» and the 30-day archive expiry are one soft deletion of exactly the archived
// switched-on Offers of a card. Switched-off points of the same card stay; photos, offer_photos, the files in
// PHOTO_STORAGE_DIR, reports and audit rows are never touched. A deleted Offer is switched off, so buyers and the public
// photo copies lose it through the existing predicates.

export class CardNotArchivedError extends Error {
  readonly code = 'CARD_NOT_ARCHIVED' as const;
  constructor() {
    super('Карточка не в архиве: удалить можно только карточку из архива.');
    this.name = 'CardNotArchivedError';
  }
}

export type ArchivedCardDeletion = { deletedOfferIds: string[]; keptOfferIds: string[] };

export type ArchiveDeletionSettings = { archiveHours: number; retentionHours: number };

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

function readSettings(dependencies: { archiveHours?: number; archiveRetentionHours?: number }): ArchiveDeletionSettings {
  return {
    archiveHours: dependencies.archiveHours ?? readActualityPolicy().archiveHours,
    retentionHours: dependencies.archiveRetentionHours ?? readArchiveRetentionHours(),
  };
}

// The one deletion both paths share, inside the caller's transaction. The card lock comes before the Offer locks (as for
// every card decision), and the archive rule is checked again under the locks.
async function deleteCardOffers(tx: Tx, input: {
  sellerId: string;
  cardId: string;
  now: Date;
  reason: OfferDeletedReason;
  settings: ArchiveDeletionSettings;
  requireExpired: boolean;
  expectedRevisions?: Record<string, number>;
}): Promise<ArchivedCardDeletion> {
  await lockCards(tx, [input.cardId]);
  const rows = await lockCardOffersIncludingDeleted(tx, input.cardId, input.sellerId);
  if (rows.length === 0) throw new OfferNotFoundError();
  const alive = rows.filter((row) => row.deletedAt === null);
  const active = alive.filter((row) => row.status === 'active');
  const deleted = rows.filter((row) => row.deletedAt !== null);

  // Repeated «Удалить» (e.g. after a lost response): the same outcome, nothing changes (P2-15.3). The expiry job never
  // reports an earlier deletion as its own: it falls through and skips the card as not archived.
  if (!input.requireExpired && active.length === 0 && deleted.length > 0) {
    const latest = Math.max(...deleted.map((row) => row.deletedAt!.getTime()));
    return {
      deletedOfferIds: deleted.filter((row) => row.deletedAt!.getTime() === latest).map((row) => row.id),
      keptOfferIds: alive.map((row) => row.id),
    };
  }

  if ((await findActiveRemovals(tx, [input.cardId])).size > 0) throw new CardRemovedByOperatorError();
  const archive = cardArchive(alive, input.now, input.settings);
  if (!archive) throw new CardNotArchivedError();
  if (input.requireExpired && input.now.getTime() < new Date(archive.expiresAt).getTime()) throw new CardNotArchivedError();

  if (input.expectedRevisions) {
    const expected = input.expectedRevisions;
    const same = Object.keys(expected).length === active.length && active.every((row) => expected[row.id] === row.revision);
    if (!same) throw new OfferChangedError();
  }

  const updated = await applyOfferSoftDeletion(tx, { offerIds: active.map((row) => row.id), reason: input.reason, deletionTime: input.now });
  if (updated.length !== active.length) throw new OfferChangedError();
  return {
    deletedOfferIds: active.map((row) => row.id),
    keptOfferIds: alive.filter((row) => row.status !== 'active').map((row) => row.id),
  };
}

// POST /api/seller/cards/:cardId/delete — the Seller's «Удалить» after the confirmation dialog.
export async function deleteArchivedCard(
  ownerUserId: string,
  cardId: string,
  input: { expectedRevisions: Record<string, number> },
  dependencies: { database?: Database; clock?: Clock; archiveHours?: number; archiveRetentionHours?: number } = {},
): Promise<ArchivedCardDeletion> {
  const database = dependencies.database ?? getDatabase();
  const settings = readSettings(dependencies);
  const now = (dependencies.clock ?? systemClock)();
  return database.transaction(async (tx) => {
    const seller = await findSellerByOwner(tx, ownerUserId);
    if (!seller) throw new SellerRequiredError();
    return deleteCardOffers(tx, {
      sellerId: seller.id,
      cardId,
      now,
      reason: 'seller',
      settings,
      requireExpired: false,
      expectedRevisions: input.expectedRevisions,
    });
  });
}

export type ExpiredArchivedCard = { cardId: string; sellerId: string };

// Cards whose archive expired: switched-on, not deleted, not removed by the operator, and the latest switched-on
// confirmation is at least ACTUALITY_ARCHIVE_HOURS + ARCHIVE_RETENTION_HOURS old. Switched-off cards never qualify (D-2 = A).
export async function findExpiredArchivedCards(
  database: Pick<Database, 'execute'>,
  now: Date,
  settings: ArchiveDeletionSettings,
): Promise<ExpiredArchivedCard[]> {
  const cutoff = new Date(now.getTime() - (settings.archiveHours + settings.retentionHours) * 60 * 60 * 1000);
  const result = await database.execute<{ card_id: string; seller_id: string }>(sql`
    select o.card_id, o.seller_id from offers o
    where o.deleted_at is null and o.status = 'active' and o.test_batch_id is null
    group by o.card_id, o.seller_id
    having max(o.last_confirmed_at) <= ${cutoff.toISOString()}::timestamptz
      and bool_and(not o.is_operator_removed)
      and not exists (
        select 1 from offer_card_removals r where r.card_id = o.card_id and r.restored_at is null and r.cleared_at is null
      )
    order by o.card_id`);
  return result.rows.map((row) => ({ cardId: row.card_id, sellerId: row.seller_id }));
}

// One expired card in its own transaction; a card restored, removed or deleted since the selection is skipped.
export async function purgeArchivedCard(
  database: Database,
  card: ExpiredArchivedCard,
  now: Date,
  settings: ArchiveDeletionSettings,
): Promise<ArchivedCardDeletion | null> {
  try {
    return await database.transaction((tx) => deleteCardOffers(tx, { ...card, now, reason: 'archive_expiry', settings, requireExpired: true }));
  } catch (error) {
    if (error instanceof CardNotArchivedError || error instanceof CardRemovedByOperatorError
      || error instanceof OfferNotFoundError || error instanceof OfferChangedError) return null;
    throw error;
  }
}

export type ArchivePurgeResult = { candidates: number; cardsDeleted: number; offersDeleted: number; skipped: number };

// pnpm offers:archive-purge (seller-archive §4.6): --dry-run only counts.
export async function purgeExpiredArchivedCards(
  database: Database,
  options: { now?: Date; dryRun: boolean; archiveHours?: number; archiveRetentionHours?: number },
): Promise<ArchivePurgeResult> {
  const now = options.now ?? systemClock();
  const settings = readSettings(options);
  const candidates = await findExpiredArchivedCards(database, now, settings);
  const result: ArchivePurgeResult = { candidates: candidates.length, cardsDeleted: 0, offersDeleted: 0, skipped: 0 };
  if (options.dryRun) return result;
  for (const card of candidates) {
    const outcome = await purgeArchivedCard(database, card, now, settings);
    if (outcome) {
      result.cardsDeleted += 1;
      result.offersDeleted += outcome.deletedOfferIds.length;
    } else {
      result.skipped += 1;
    }
  }
  return result;
}
