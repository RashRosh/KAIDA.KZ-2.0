import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { getDatabase } from '../../db/client';
import { users } from '../identity/db/users.table';
import { locations } from '../locations/db/locations.table';
import { readPhotoStorageDirectory } from '../media/config/photo-storage.config';
import { photos } from '../media/db/photos.table';
import { processPhoto } from '../media/processing/process-photo';
import { createDiskPhotoStorage } from '../media/storage/photo-storage';
import { offerCardRemovals } from '../moderation/db/offer-card-removals.table';
import { offerPhotos } from '../offers/db/offer-photos.table';
import { offers } from '../offers/db/offers.table';
import { offerTitleSearchText } from '../offers/title/offer-title';
import { sellers } from '../sellers/db/sellers.table';
import { testSeedBatches } from './db/test-seed-batches.table';
import {
  DEFAULT_TEST_SEED_BATCH_ID,
  deterministicUuid,
  EXACT_SYNTHETIC_CARD_COUNT,
  EXACT_SYNTHETIC_OFFER_COUNT,
  SYNTHETIC_FOOD_LOCATIONS,
  SYNTHETIC_FOOD_OFFERS,
  SYNTHETIC_FOOD_SELLERS,
  SYNTHETIC_OWNER_PHONE_E164,
  TEST_BATCH_ID_PATTERN,
  validateSyntheticFoodDataset,
} from './synthetic-food-dataset';

export interface SeedTestProductsOptions {
  batchId?: string;
  database?: Database;
  photoStorageDir?: string;
  assetRootDir?: string;
  createdByUserId?: string | null;
  now?: Date;
}

export interface DryRunTestProductsResult {
  batchId: string;
  valid: boolean;
  errors: string[];
  stats: ReturnType<typeof validateSyntheticFoodDataset>['stats'];
}

export interface ApplyTestProductsResult {
  batchId: string;
  status: 'applied' | 'already_exists';
  sellersCount: number;
  locationsCount: number;
  cardsCount: number;
  offersCount: number;
  photosCount: number;
  offerIds: string[];
  photoIds: string[];
  sellerIds: string[];
  locationIds: string[];
}

export interface RollbackTestProductsResult {
  batchId: string;
  status: 'rolled_back' | 'not_found';
  deletedCards: number;
  deletedOffers: number;
  deletedPhotos: number;
  deletedLocations: number;
  deletedSellers: number;
  deletedPhotoFiles: number;
  syntheticOwnerRemoved: boolean;
}

export function assertValidBatchId(batchId: string): string {
  const trimmed = batchId.trim();
  if (!TEST_BATCH_ID_PATTERN.test(trimmed)) {
    throw new Error('batch-id must match ^[a-z0-9][a-z0-9_-]{2,63}$');
  }
  return trimmed;
}

export function dryRunTestProductsSeed(batchId: string = DEFAULT_TEST_SEED_BATCH_ID): DryRunTestProductsResult {
  const validBatchId = assertValidBatchId(batchId);
  const validation = validateSyntheticFoodDataset();
  return {
    batchId: validBatchId,
    valid: validation.valid,
    errors: validation.errors,
    stats: validation.stats,
  };
}

interface PreparedPhotoFile {
  photoId: string;
  offerId: string;
  position: number;
  width: number;
  height: number;
  display: Buffer;
  thumb: Buffer;
}

async function prepareSyntheticPhotos(
  batchId: string,
  assetRootDir: string,
): Promise<PreparedPhotoFile[]> {
  const processedByAsset = new Map<string, Awaited<ReturnType<typeof processPhoto>>>();
  const prepared: PreparedPhotoFile[] = [];

  for (const spec of SYNTHETIC_FOOD_OFFERS) {
    const offerId = deterministicUuid(batchId, `offer:${spec.key}`);
    for (let position = 0; position < spec.photoAssetPaths.length; position += 1) {
      const relAssetPath = spec.photoAssetPaths[position]!;
      let processed = processedByAsset.get(relAssetPath);
      if (!processed) {
        const fullPath = path.resolve(assetRootDir, relAssetPath);
        const rawBytes = await readFile(fullPath);
        processed = await processPhoto(rawBytes);
        processedByAsset.set(relAssetPath, processed);
      }
      const photoId = deterministicUuid(batchId, `photo:${spec.key}:${position}`);
      prepared.push({
        photoId,
        offerId,
        position,
        width: processed.width,
        height: processed.height,
        display: processed.display,
        thumb: processed.thumb,
      });
    }
  }

  return prepared;
}

async function removeDiskPhotoFiles(photoStorageDir: string, photoIds: readonly string[]): Promise<number> {
  let deleted = 0;
  for (const photoId of photoIds) {
    for (const variant of ['display', 'thumb'] as const) {
      const filePath = path.join(photoStorageDir, photoId.slice(0, 2), `${photoId}.${variant}.webp`);
      try {
        await rm(filePath, { force: true });
        deleted += 1;
      } catch {
        // Ignore missing files during cleanup.
      }
    }
  }
  return deleted;
}

export async function applyTestProductsSeed(
  options: SeedTestProductsOptions = {},
): Promise<ApplyTestProductsResult> {
  const batchId = assertValidBatchId(options.batchId ?? DEFAULT_TEST_SEED_BATCH_ID);
  const validation = validateSyntheticFoodDataset();
  if (!validation.valid) {
    throw new Error(`Synthetic dataset validation failed: ${validation.errors.join('; ')}`);
  }

  const db = options.database ?? getDatabase();
  const photoStorageDir = options.photoStorageDir ?? readPhotoStorageDirectory();
  const assetRootDir = options.assetRootDir ?? process.cwd();
  const now = options.now ?? new Date();

  const existingBatch = await db
    .select({ batchId: testSeedBatches.batchId })
    .from(testSeedBatches)
    .where(eq(testSeedBatches.batchId, batchId))
    .limit(1);

  if (existingBatch.length > 0) {
    const [existingOffers, existingPhotos, existingSellers, existingLocations] = await Promise.all([
      db.select({ id: offers.id, cardId: offers.cardId }).from(offers).where(eq(offers.testBatchId, batchId)),
      db.select({ id: photos.id }).from(photos).where(eq(photos.testBatchId, batchId)),
      db.select({ id: sellers.id }).from(sellers).where(eq(sellers.testBatchId, batchId)),
      db.select({ id: locations.id }).from(locations).where(eq(locations.testBatchId, batchId)),
    ]);
    const existingCardsCount = new Set(existingOffers.map((r) => r.cardId)).size;
    if (existingCardsCount !== EXACT_SYNTHETIC_CARD_COUNT || existingOffers.length !== EXACT_SYNTHETIC_OFFER_COUNT) {
      throw new Error(
        `Existing test batch "${batchId}" has ${existingCardsCount} cards / ${existingOffers.length} offers instead of ${EXACT_SYNTHETIC_CARD_COUNT} cards / ${EXACT_SYNTHETIC_OFFER_COUNT} offers. Roll back first.`,
      );
    }
    return {
      batchId,
      status: 'already_exists',
      sellersCount: existingSellers.length,
      locationsCount: existingLocations.length,
      cardsCount: existingCardsCount,
      offersCount: existingOffers.length,
      photosCount: existingPhotos.length,
      offerIds: existingOffers.map((r) => r.id),
      photoIds: existingPhotos.map((r) => r.id),
      sellerIds: existingSellers.map((r) => r.id),
      locationIds: existingLocations.map((r) => r.id),
    };
  }

  const preparedPhotos = await prepareSyntheticPhotos(batchId, assetRootDir);
  const storage = createDiskPhotoStorage(photoStorageDir);
  const writtenPhotoIds: string[] = [];

  try {
    for (const item of preparedPhotos) {
      await storage.write(item.photoId, 'display', item.display);
      await storage.write(item.photoId, 'thumb', item.thumb);
      writtenPhotoIds.push(item.photoId);
    }

    const sellerIds = SYNTHETIC_FOOD_SELLERS.map((s) => deterministicUuid(batchId, `seller:${s.key}`));
    const locationIds = SYNTHETIC_FOOD_LOCATIONS.map((l) => deterministicUuid(batchId, `location:${l.key}`));
    const offerIds = SYNTHETIC_FOOD_OFFERS.map((o) => deterministicUuid(batchId, `offer:${o.key}`));

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`test-seed-batch:${batchId}`}, 0))`);
      const recheck = await tx
        .select({ batchId: testSeedBatches.batchId })
        .from(testSeedBatches)
        .where(eq(testSeedBatches.batchId, batchId))
        .limit(1);
      if (recheck.length > 0) return;

      const syntheticOwnerId = deterministicUuid('global-synthetic-owner', SYNTHETIC_OWNER_PHONE_E164);
      const [insertedUser] = await tx
        .insert(users)
        .values({
          id: syntheticOwnerId,
          phoneE164: SYNTHETIC_OWNER_PHONE_E164,
          createdAt: now,
        })
        .onConflictDoNothing({ target: users.phoneE164 })
        .returning({ id: users.id });

      const ownerUserId = insertedUser?.id ?? (
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.phoneE164, SYNTHETIC_OWNER_PHONE_E164))
          .limit(1)
      )[0]!.id;

      await tx.insert(testSeedBatches).values({
        batchId,
        productCount: EXACT_SYNTHETIC_CARD_COUNT,
        offerCount: EXACT_SYNTHETIC_OFFER_COUNT,
        syntheticOwnerUserId: ownerUserId,
        createdByUserId: options.createdByUserId ?? null,
        createdAt: now,
      });

      const sellerIdByKey = new Map<string, string>();
      for (const spec of SYNTHETIC_FOOD_SELLERS) {
        const id = deterministicUuid(batchId, `seller:${spec.key}`);
        sellerIdByKey.set(spec.key, id);
        await tx.insert(sellers).values({
          id,
          displayName: spec.displayName,
          ownerUserId: null,
          contactPhoneE164: null,
          whatsappPhoneE164: null,
          telegramUsername: null,
          instagramUsername: null,
          testBatchId: batchId,
        });
      }

      const locationIdByKey = new Map<string, string>();
      for (const spec of SYNTHETIC_FOOD_LOCATIONS) {
        const id = deterministicUuid(batchId, `location:${spec.key}`);
        locationIdByKey.set(spec.key, id);
        await tx.insert(locations).values({
          id,
          sellerId: sellerIdByKey.get(spec.sellerKey)!,
          name: spec.name,
          addressText: spec.addressText,
          type: spec.type,
          latitude: spec.latitude,
          longitude: spec.longitude,
          phoneE164: null,
          whatsappPhoneE164: null,
          telegramUsername: null,
          telegramVerifiedAt: null,
          openingHours: spec.openingHours,
          openingHoursNeedsReview: false,
          createdAt: now,
          testBatchId: batchId,
        });
      }

      for (const spec of SYNTHETIC_FOOD_OFFERS) {
        const id = deterministicUuid(batchId, `offer:${spec.key}`);
        const cardId = deterministicUuid(batchId, `card:${spec.cardKey}`);
        const sellerId = sellerIdByKey.get(spec.sellerKey)!;
        const locationId = locationIdByKey.get(spec.locationKey)!;
        const confirmedAt = new Date(now.getTime() - spec.ageMinutes * 60_000);

        await tx.insert(offers).values({
          id,
          productId: null,
          title: spec.title,
          titleSearch: offerTitleSearchText(spec.title),
          cardId,
          priceOwn: spec.priceOwn === true,
          packAmount: spec.packAmount,
          packUnit: spec.packUnit,
          sellerId,
          locationId,
          priceAmount: spec.priceAmount,
          priceCurrency: spec.priceAmount !== null ? 'KZT' : null,
          priceUnitCode: spec.priceUnitCode,
          priceUnitValue: spec.priceUnitValue,
          wholesalePriceAmount: spec.wholesalePriceAmount,
          wholesaleBatchCount: spec.wholesaleBatchCount,
          wholesaleContainer: spec.wholesaleContainer,
          wholesaleContainerText: spec.wholesaleContainerText,
          wholesalePerContainer: spec.wholesalePerContainer,
          sellerComment: spec.sellerComment,
          sellerCommentVersion: 1,
          status: spec.status,
          lastConfirmedAt: confirmedAt,
          revision: 1,
          createdAt: confirmedAt,
          updatedAt: confirmedAt,
          testBatchId: batchId,
        });

        if (spec.operatorRemoved) {
          await tx.insert(offerCardRemovals).values({
            cardId,
            sellerId,
            reason: 'other',
            comment: 'Тестовое снятие оператором (демо-состояние).',
            removedByUserId: ownerUserId,
            removedAt: confirmedAt,
          });
        }
      }

      for (const photo of preparedPhotos) {
        await tx.insert(photos).values({
          id: photo.photoId,
          ownerUserId,
          width: photo.width,
          height: photo.height,
          createdAt: now,
          testBatchId: batchId,
        });
        await tx.insert(offerPhotos).values({
          offerId: photo.offerId,
          photoId: photo.photoId,
          position: photo.position,
        });
      }

      const [insertedCounts] = await tx
        .select({
          offersCount: sql<number>`count(*)::int`,
          cardsCount: sql<number>`count(distinct ${offers.cardId})::int`,
        })
        .from(offers)
        .where(eq(offers.testBatchId, batchId));

      if (
        (insertedCounts?.cardsCount ?? 0) !== EXACT_SYNTHETIC_CARD_COUNT
        || (insertedCounts?.offersCount ?? 0) !== EXACT_SYNTHETIC_OFFER_COUNT
      ) {
        throw new Error(
          `Batch "${batchId}" inserted ${insertedCounts?.cardsCount ?? 0} cards / ${insertedCounts?.offersCount ?? 0} offers instead of exact ${EXACT_SYNTHETIC_CARD_COUNT} cards / ${EXACT_SYNTHETIC_OFFER_COUNT} offers`,
        );
      }
    });

    return {
      batchId,
      status: 'applied',
      sellersCount: sellerIds.length,
      locationsCount: locationIds.length,
      cardsCount: EXACT_SYNTHETIC_CARD_COUNT,
      offersCount: offerIds.length,
      photosCount: writtenPhotoIds.length,
      offerIds,
      photoIds: writtenPhotoIds,
      sellerIds,
      locationIds,
    };
  } catch (error) {
    // Clean up any disk files written before a failed DB transaction.
    if (writtenPhotoIds.length > 0) {
      await removeDiskPhotoFiles(photoStorageDir, writtenPhotoIds);
    }
    throw error;
  }
}

export async function rollbackTestProductsSeed(
  options: SeedTestProductsOptions = {},
): Promise<RollbackTestProductsResult> {
  const batchId = assertValidBatchId(options.batchId ?? DEFAULT_TEST_SEED_BATCH_ID);
  const db = options.database ?? getDatabase();
  const photoStorageDir = options.photoStorageDir ?? readPhotoStorageDirectory();

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`test-seed-batch:${batchId}`}, 0))`);

    const [batch] = await tx
      .select({
        batchId: testSeedBatches.batchId,
        syntheticOwnerUserId: testSeedBatches.syntheticOwnerUserId,
      })
      .from(testSeedBatches)
      .where(eq(testSeedBatches.batchId, batchId))
      .limit(1);

    if (!batch) {
      return null;
    }

    const batchOffers = await tx
      .select({ id: offers.id, cardId: offers.cardId })
      .from(offers)
      .where(eq(offers.testBatchId, batchId));
    const batchPhotos = await tx
      .select({ id: photos.id })
      .from(photos)
      .where(eq(photos.testBatchId, batchId));

    const offerIds = batchOffers.map((o) => o.id);
    const cardIds = [...new Set(batchOffers.map((o) => o.cardId))];
    const photoIds = batchPhotos.map((p) => p.id);

    if (cardIds.length > 0) {
      await tx.delete(offerCardRemovals).where(inArray(offerCardRemovals.cardId, cardIds));
    }
    if (offerIds.length > 0) {
      await tx.delete(offerPhotos).where(inArray(offerPhotos.offerId, offerIds));
    }

    const deletedOffers = await tx.delete(offers).where(eq(offers.testBatchId, batchId)).returning({ id: offers.id });
    const deletedPhotos = await tx.delete(photos).where(eq(photos.testBatchId, batchId)).returning({ id: photos.id });
    const deletedLocations = await tx.delete(locations).where(eq(locations.testBatchId, batchId)).returning({ id: locations.id });
    const deletedSellers = await tx.delete(sellers).where(eq(sellers.testBatchId, batchId)).returning({ id: sellers.id });
    await tx.delete(testSeedBatches).where(eq(testSeedBatches.batchId, batchId));

    // Remove the synthetic owner user if no other test seed batch references it.
    const remainingBatches = await tx
      .select({ batchId: testSeedBatches.batchId })
      .from(testSeedBatches)
      .where(eq(testSeedBatches.syntheticOwnerUserId, batch.syntheticOwnerUserId))
      .limit(1);

    let syntheticOwnerRemoved = false;
    if (remainingBatches.length === 0) {
      const deletedUsers = await tx
        .delete(users)
        .where(eq(users.id, batch.syntheticOwnerUserId))
        .returning({ id: users.id });
      syntheticOwnerRemoved = deletedUsers.length > 0;
    }

    return {
      photoIds,
      deletedCards: cardIds.length,
      deletedOffers: deletedOffers.length,
      deletedPhotos: deletedPhotos.length,
      deletedLocations: deletedLocations.length,
      deletedSellers: deletedSellers.length,
      syntheticOwnerRemoved,
    };
  });

  if (!txResult) {
    return {
      batchId,
      status: 'not_found',
      deletedCards: 0,
      deletedOffers: 0,
      deletedPhotos: 0,
      deletedLocations: 0,
      deletedSellers: 0,
      deletedPhotoFiles: 0,
      syntheticOwnerRemoved: false,
    };
  }

  const deletedPhotoFiles = await removeDiskPhotoFiles(photoStorageDir, txResult.photoIds);

  return {
    batchId,
    status: 'rolled_back',
    deletedCards: txResult.deletedCards,
    deletedOffers: txResult.deletedOffers,
    deletedPhotos: txResult.deletedPhotos,
    deletedLocations: txResult.deletedLocations,
    deletedSellers: txResult.deletedSellers,
    deletedPhotoFiles,
    syntheticOwnerRemoved: txResult.syntheticOwnerRemoved,
  };
}
