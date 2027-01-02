import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { offerPhotos } from '../../offers/db/offer-photos.table';
import { offers } from '../../offers/db/offers.table';
import { PHOTO_UNATTACHED_GRACE_HOURS } from '../config/photo-limits';
import { photos } from '../db/photos.table';

export type PhotoDb = Pick<Database, 'insert' | 'select' | 'update'>;

const referencedByDraft = sql`exists (
  select 1
  from offer_drafts od
  join sellers s on s.id = od.seller_id
  where s.owner_user_id = "photos"."owner_user_id"
    and exists (
      select 1
      from jsonb_array_elements_text(coalesce(od.payload->'photoIds', '[]'::jsonb)) as elem(photo_id)
      where elem.photo_id = "photos"."id"::text
    )
)`;

const referencedByPendingChangeSet = sql`exists (
  select 1
  from seller_change_item_photos scip
  join seller_change_items sci on sci.id = scip.item_id
  join seller_change_sets scs on scs.id = sci.change_set_id
  where scip.photo_id = "photos"."id"
    and scs.status = 'pending'
)`;

const referencedByConfirmedChangeSet = sql`exists (
  select 1
  from seller_change_item_photos scip
  join seller_change_items sci on sci.id = scip.item_id
  join seller_change_sets scs on scs.id = sci.change_set_id
  where scip.photo_id = "photos"."id"
    and scs.status = 'confirmed'
)`;

export async function insertPhoto(database: PhotoDb, values: { id: string; ownerUserId: string; width: number; height: number }) {
  await database.insert(photos).values(values);
}

// PH5 §2.1: Active unattached photos = owned, not logically released, not currently attached to an offer, never attached
// via a confirmed ChangeSet (so replaced card photos never leak back into the quota), and either uploaded within the
// 24h grace window or still referenced by an active draft / pending ChangeSet.
export async function countUnattachedPhotos(database: PhotoDb, ownerUserId: string, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PHOTO_UNATTACHED_GRACE_HOURS * 60 * 60_000);
  const rows = await database.select({ count: sql<number>`count(*)::int` }).from(photos).where(and(
    eq(photos.ownerUserId, ownerUserId),
    isNull(photos.releasedAt),
    sql`not exists (select 1 from offer_photos op where op.photo_id = "photos"."id")`,
    sql`not (${referencedByConfirmedChangeSet})`,
    sql`("photos"."created_at" >= ${cutoff} or ${referencedByDraft} or ${referencedByPendingChangeSet})`,
  ));
  return rows[0]?.count ?? 0;
}

// Rolling 24h upload count (includes logically released uploads) to prevent disk-fill loops.
export async function countRecentUploads(database: PhotoDb, ownerUserId: string, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60_000);
  const rows = await database.select({ count: sql<number>`count(*)::int` }).from(photos).where(and(
    eq(photos.ownerUserId, ownerUserId),
    gte(photos.createdAt, cutoff),
  ));
  return rows[0]?.count ?? 0;
}

// Logically releases unattached photos from the 50-photo quota without deleting DB rows or files in PHOTO_STORAGE_DIR (R2).
export async function releaseUnattachedPhotos(
  database: Pick<Database, 'update'>,
  ownerUserId: string,
  photoIds: string[],
  now: Date = new Date(),
): Promise<string[]> {
  const uniqueIds = [...new Set(photoIds)];
  if (uniqueIds.length === 0) return [];
  const rows = await database.update(photos)
    .set({ releasedAt: now })
    .where(and(
      inArray(photos.id, uniqueIds),
      eq(photos.ownerUserId, ownerUserId),
      isNull(photos.releasedAt),
      sql`not exists (select 1 from offer_photos op where op.photo_id = "photos"."id")`,
      sql`not exists (select 1 from offer_report_photos orp where orp.photo_id = "photos"."id")`,
      sql`not (${referencedByDraft})`,
      sql`not (${referencedByPendingChangeSet})`,
      sql`not (${referencedByConfirmedChangeSet})`,
    ))
    .returning({ id: photos.id });
  return rows.map((row) => row.id);
}

export async function findPhotosOwnedBy(database: Pick<Database, 'select'>, photoIds: string[], ownerUserId: string) {
  if (photoIds.length === 0) return [];
  return database.select({ id: photos.id }).from(photos)
    .where(and(inArray(photos.id, photoIds), eq(photos.ownerUserId, ownerUserId), isNull(photos.releasedAt)));
}

export async function findPhotoAccess(database: Pick<Database, 'select'>, photoId: string) {
  const rows = await database.select({
    ownerUserId: photos.ownerUserId,
    // Explicit aliases: drizzle leaves single-table column refs unqualified, which would bind to the inner tables.
    // Test photos (photos.test_batch_id IS NOT NULL or attached to any test offer) are NEVER public.
    publicViaActiveOffer: sql<boolean>`"photos"."test_batch_id" is null and exists (
      select 1 from offer_photos op inner join offers o on o.id = op.offer_id
      where op.photo_id = "photos"."id" and o.status = 'active'
        and o.test_batch_id is null
        and not exists (
          select 1 from offer_card_removals r
          where r.card_id = o.card_id and r.restored_at is null and r.cleared_at is null
        )
    )`,
    attachedToOffer: sql<boolean>`exists (select 1 from offer_photos op2 where op2.photo_id = "photos"."id")`,
    isTestPhoto: sql<boolean>`("photos"."test_batch_id" is not null or exists (
      select 1 from offer_photos op3 inner join offers o3 on o3.id = op3.offer_id
      where op3.photo_id = "photos"."id" and o3.test_batch_id is not null
    ))`,
  }).from(photos).where(eq(photos.id, photoId)).limit(1);
  return rows[0] ?? null;
}

// perf-photos: every photo that is public right now — attached to an active non-test Offer of a card not removed by an operator.
// Test photos are NEVER public and NEVER mirrored into PUBLIC_PHOTO_DIR.
export async function listPublicPhotoIds(database: Pick<Database, 'selectDistinct'>): Promise<string[]> {
  const rows = await database.selectDistinct({ id: offerPhotos.photoId })
    .from(offerPhotos)
    .innerJoin(offers, eq(offers.id, offerPhotos.offerId))
    .innerJoin(photos, eq(photos.id, offerPhotos.photoId))
    .where(and(
      eq(offers.status, 'active'),
      eq(offers.isOperatorRemoved, false),
      isNull(offers.testBatchId),
      isNull(photos.testBatchId),
    ));
  return rows.map((row) => row.id);
}
