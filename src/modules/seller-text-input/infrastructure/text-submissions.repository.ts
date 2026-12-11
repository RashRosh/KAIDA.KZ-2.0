import { and, asc, desc, eq, gt, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { offerDrafts } from '../../offers/db/offer-drafts.table';
import { sellerChangeItemPhotos } from '../../seller-input/db/seller-change-item-photos.table';
import { sellerChangeItems } from '../../seller-input/db/seller-change-items.table';
import { sellerChangeSets } from '../../seller-input/db/seller-change-sets.table';
import {
  type DraftPublishProposal,
  type SellerTextSubmissionResult,
  type SellerTextSubmissionStatus,
  sellerTextSubmissions,
} from '../db/seller-text-submissions.table';

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>;
export type SubmissionRow = typeof sellerTextSubmissions.$inferSelect;
export type SubmissionKey = { sellerId: string; requestId: string };

const byKey = (key: SubmissionKey) => and(
  eq(sellerTextSubmissions.sellerId, key.sellerId),
  eq(sellerTextSubmissions.requestId, key.requestId),
);

export async function purgeExpiredSubmissions(db: Database, now: Date): Promise<void> {
  const expired = lt(sellerTextSubmissions.expiresAt, now);
  await db.transaction(async (tx) => {
    const rows = await tx.select({ result: sellerTextSubmissions.result }).from(sellerTextSubmissions)
      .where(expired)
      .orderBy(asc(sellerTextSubmissions.sellerId), asc(sellerTextSubmissions.requestId)).for('update');
    const ids = [...new Set(rows.flatMap(({ result }) => [
      ...(result?.draftPublishProposals ?? []), ...(result?.unifiedProposals ?? []),
    ].map(({ changeSetId }) => changeSetId)))];
    // Drop pending proposals before their draft snapshots expire so that they cannot confirm as ordinary create sets.
    if (ids.length) await deletePendingChangeSets(tx, inArray(sellerChangeSets.id, ids));
    await tx.delete(sellerTextSubmissions).where(expired);
  });
}

async function deletePendingChangeSets(db: Pick<Db, 'select' | 'delete'>, matches: SQL | undefined): Promise<void> {
  const rows = await db.select({ id: sellerChangeSets.id }).from(sellerChangeSets)
    .where(and(matches, eq(sellerChangeSets.status, 'proposed'))).orderBy(asc(sellerChangeSets.id)).for('update');
  const ids = rows.map(({ id }) => id);
  if (!ids.length) return;
  const itemIds = db.select({ id: sellerChangeItems.id }).from(sellerChangeItems).where(inArray(sellerChangeItems.changeSetId, ids));
  await db.delete(sellerChangeItemPhotos).where(inArray(sellerChangeItemPhotos.itemId, itemIds));
  await db.delete(sellerChangeItems).where(inArray(sellerChangeItems.changeSetId, ids));
  await db.delete(sellerChangeSets).where(inArray(sellerChangeSets.id, ids));
}

export async function deleteUnconfirmedDraftChangeSets(db: Pick<Db, 'select' | 'delete'>, sellerId: string, draftIds: string[]): Promise<void> {
  await deletePendingChangeSets(db, and(eq(sellerChangeSets.sellerId, sellerId), inArray(sellerChangeSets.draftId, draftIds)));
}

// Rule 6: the database decides the single winner of a race for a new key.
export async function insertProcessingSubmission(db: Db, row: SubmissionKey & {
  textDigest: string; parser: 'fake' | 'real'; attemptId: string; now: Date; expiresAt: Date;
}): Promise<boolean> {
  const inserted = await db.insert(sellerTextSubmissions).values({
    sellerId: row.sellerId,
    requestId: row.requestId,
    textDigest: row.textDigest,
    parser: row.parser,
    status: 'processing',
    attemptId: row.attemptId,
    attemptStartedAt: row.now,
    createdAt: row.now,
    expiresAt: row.expiresAt,
  }).onConflictDoNothing().returning({ requestId: sellerTextSubmissions.requestId });
  return inserted.length === 1;
}

export async function findSubmission(db: Db, key: SubmissionKey, lock = false): Promise<SubmissionRow | null> {
  const query = db.select().from(sellerTextSubmissions).where(byKey(key)).limit(1);
  const rows = lock ? await query.for('update') : await query;
  return rows[0] ?? null;
}

// Rule 5: take over a failed or stale attempt — only if nobody else changed the row since it was read.
export async function takeOverSubmission(db: Db, key: SubmissionKey, seen: { attemptId: string; status: SellerTextSubmissionStatus },
  attemptId: string, now: Date): Promise<boolean> {
  const rows = await db.update(sellerTextSubmissions)
    .set({ status: 'processing', attemptId, attemptStartedAt: now, failureCode: null })
    .where(and(byKey(key), eq(sellerTextSubmissions.attemptId, seen.attemptId), eq(sellerTextSubmissions.status, seen.status)))
    .returning({ requestId: sellerTextSubmissions.requestId });
  return rows.length === 1;
}

// Rule 8: only the attempt that still owns the row records the failure.
export async function markSubmissionFailed(db: Db, key: SubmissionKey, attemptId: string, failureCode: string): Promise<void> {
  await db.update(sellerTextSubmissions)
    .set({ status: 'failed', failureCode })
    .where(and(byKey(key), eq(sellerTextSubmissions.attemptId, attemptId), eq(sellerTextSubmissions.status, 'processing')));
}

export async function markSubmissionSucceeded(db: Db, key: SubmissionKey, result: SellerTextSubmissionResult, now: Date): Promise<void> {
  await db.update(sellerTextSubmissions)
    .set({ status: 'succeeded', result, completedAt: now, failureCode: null })
    .where(byKey(key));
}

export async function findSellerDraftsByIds(db: Pick<Db, 'select'>, sellerId: string, ids: string[], lock = false) {
  if (ids.length === 0) return [];
  const query = db.select().from(offerDrafts).where(and(eq(offerDrafts.sellerId, sellerId), inArray(offerDrafts.id, ids)));
  return lock ? query.orderBy(asc(offerDrafts.id)).for('update') : query;
}

// Connected journey (contract §16): the Seller's submissions still inside the retry period, newest first.
export async function listLiveSubmissions(db: Db, sellerId: string, now: Date, limit = 10): Promise<SubmissionRow[]> {
  return db.select().from(sellerTextSubmissions)
    .where(and(eq(sellerTextSubmissions.sellerId, sellerId), eq(sellerTextSubmissions.status, 'succeeded'), gt(sellerTextSubmissions.expiresAt, now)))
    .orderBy(desc(sellerTextSubmissions.createdAt))
    .limit(limit);
}

// text-duplicates §4.5: the result after a held line got its draft; called under the row lock.
export async function replaceSubmissionResult(db: Db, key: SubmissionKey, result: SellerTextSubmissionResult): Promise<void> {
  await db.update(sellerTextSubmissions).set({ result }).where(and(byKey(key), eq(sellerTextSubmissions.status, 'succeeded')));
}

// text-availability §4.1 item 5: remember a switch-off proposal made from this review (bookkeeping only).
export async function recordAvailabilityChangeSet(db: Pick<Database, 'execute'>, key: SubmissionKey, changeSetId: string): Promise<void> {
  await db.execute(sql`
    UPDATE seller_text_submissions
    SET result = jsonb_set(result, '{availabilityChangeSetIds}', COALESCE(result->'availabilityChangeSetIds', '[]'::jsonb) || to_jsonb(${changeSetId}::text))
    WHERE seller_id = ${key.sellerId} AND request_id = ${key.requestId} AND status = 'succeeded'`);
}

export async function recordDraftPublishProposal(db: Pick<Database, 'execute'>, key: SubmissionKey, proposal: DraftPublishProposal): Promise<void> {
  await db.execute(sql`
    UPDATE seller_text_submissions
    SET result = jsonb_set(result, '{draftPublishProposals}',
      COALESCE(result->'draftPublishProposals', '[]'::jsonb) || ${JSON.stringify([proposal])}::jsonb)
    WHERE seller_id = ${key.sellerId} AND request_id = ${key.requestId} AND status = 'succeeded'`);
}

export async function lockTextSubmissionForProposal(db: Pick<Db, 'select'>, sellerId: string, changeSetId: string) {
  const target = JSON.stringify([{ changeSetId }]);
  const [row] = await db.select({ result: sellerTextSubmissions.result, expiresAt: sellerTextSubmissions.expiresAt })
    .from(sellerTextSubmissions)
    .where(and(eq(sellerTextSubmissions.sellerId, sellerId), eq(sellerTextSubmissions.status, 'succeeded'),
      sql`(${sellerTextSubmissions.result}->'draftPublishProposals' @> ${target}::jsonb
        OR ${sellerTextSubmissions.result}->'unifiedProposals' @> ${target}::jsonb)`))
    .limit(1).for('update');
  if (!row) return null;
  const proposal = row.result?.draftPublishProposals?.find((entry) => entry.changeSetId === changeSetId);
  return { expiresAt: row.expiresAt, draftProposal: proposal };
}

export async function lockTextSubmissionForSingleDraftChangeSet(db: Pick<Db, 'select'>, sellerId: string, changeSetId: string) {
  await db.select({ requestId: sellerTextSubmissions.requestId }).from(sellerTextSubmissions)
    .innerJoin(sellerChangeSets, and(eq(sellerChangeSets.id, changeSetId), eq(sellerChangeSets.sellerId, sellerId),
      sql`${sellerTextSubmissions.result}->'draftIds' ? ${sellerChangeSets.draftId}::text`))
    .where(and(eq(sellerTextSubmissions.sellerId, sellerId), eq(sellerTextSubmissions.status, 'succeeded')))
    .orderBy(asc(sellerTextSubmissions.requestId)).for('update', { of: sellerTextSubmissions });
}

// Called by the confirm step before it removes a published draft: bookkeeping only, publication is unchanged.
export async function recordPublishedTextDraft(db: Pick<Database, 'execute'>, sellerId: string, draftId: string): Promise<void> {
  await db.execute(sql`
    UPDATE seller_text_submissions
    SET result = jsonb_set(result, '{publishedDraftIds}', COALESCE(result->'publishedDraftIds', '[]'::jsonb) || to_jsonb(${draftId}::text))
    WHERE seller_id = ${sellerId} AND status = 'succeeded' AND result->'draftIds' ? ${draftId}
      AND NOT COALESCE(result->'publishedDraftIds', '[]'::jsonb) ? ${draftId}`);
}
