import { sellerTextSubmissions } from '../../seller-text-input/db/seller-text-submissions.table';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import type { LocationType } from '../../locations/contracts/location.contract';
import { locations } from '../../locations/db/locations.table';
import { offers } from '../../offers/db/offers.table';
import type { OfferStatus } from '../../offers/db/offers.table';
import { formatPriceUnit, priceUnitFromColumns, priceUnitToColumns, type PriceUnit } from '../../offers/price-unit/price-unit';
import { formatPack, packFromColumns, type Pack } from '../../offers/pack/pack';
import { formatWholesaleBatch, wholesaleFromColumns, wholesaleToColumns, type Wholesale } from '../../offers/wholesale/wholesale';
import type { Locale } from '../../../i18n/config';
import { sellers } from '../../sellers/db/sellers.table';
import type { TrackedAvailabilityItem } from '../contracts/availability.contract';
import type { SellerChangeSetView } from '../contracts/seller-change-set.contract';
import { sellerChangeItemPhotos } from '../db/seller-change-item-photos.table';
import { sellerChangeItems, type SellerOfferManagementAction } from '../db/seller-change-items.table';
import { sellerChangeSets } from '../db/seller-change-sets.table';

export type SellerInputDb = Pick<Database, 'insert' | 'select' | 'update'>;

// seller-showcase-editor: the card fields every item carries; shared by all Offers of one card except priceOwn.
export type ChangeItemCardFields = {
  title: string;
  productId: string | null;
  cardId: string;
  priceOwn: boolean;
  pack: Pack | null;
  // wholesale-price: the card's wholesale line; null = none.
  wholesale: Wholesale | null;
};

function cardColumns(card: ChangeItemCardFields) {
  return {
    title: card.title,
    productId: card.productId,
    cardId: card.cardId,
    priceOwn: card.priceOwn,
    packAmount: card.pack?.amount ?? null,
    packUnit: card.pack?.unit ?? null,
    ...wholesaleToColumns(card.wholesale),
  };
}

export async function insertItemPhotos(database: SellerInputDb, itemId: string, photoIds: string[]) {
  if (photoIds.length === 0) return;
  await database.insert(sellerChangeItemPhotos).values(photoIds.map((photoId, position) => ({ itemId, photoId, position })));
}

export async function findItemPhotoIds(database: SellerInputDb, itemIds: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (itemIds.length === 0) return result;
  const rows = await database.select({ itemId: sellerChangeItemPhotos.itemId, photoId: sellerChangeItemPhotos.photoId })
    .from(sellerChangeItemPhotos)
    .where(inArray(sellerChangeItemPhotos.itemId, itemIds))
    .orderBy(asc(sellerChangeItemPhotos.itemId), asc(sellerChangeItemPhotos.position));
  for (const row of rows) result.set(row.itemId, [...(result.get(row.itemId) ?? []), row.photoId]);
  return result;
}

export async function findOwnedLocation(database: SellerInputDb, locationId: string, sellerId: string) {
  const rows = await database.select({
    id: locations.id,
    sellerId: locations.sellerId,
    name: locations.name,
    addressText: locations.addressText,
    type: locations.type,
  }).from(locations).where(and(eq(locations.id, locationId), eq(locations.sellerId, sellerId))).limit(1);
  const row = rows[0];
  return row ? { ...row, type: row.type as LocationType } : null;
}

export async function createChangeSet(database: SellerInputDb, sellerId: string, draftId: string | null = null) {
  const rows = await database.insert(sellerChangeSets).values({ sellerId, status: 'proposed', draftId }).returning({
    id: sellerChangeSets.id,
    status: sellerChangeSets.status,
    createdAt: sellerChangeSets.createdAt,
    confirmedAt: sellerChangeSets.confirmedAt,
  });
  const changeSet = rows[0];
  if (!changeSet) throw new Error('SellerChangeSet insert did not return a row');
  return changeSet;
}

export async function createChangeItem(database: SellerInputDb, values: {
  changeSetId: string;
  card: ChangeItemCardFields;
  locationId: string;
  priceAmount: string | null;
  priceCurrency: 'KZT' | null;
  priceUnit: PriceUnit | null;
  sellerComment: string | null;
}) {
  const rows = await database.insert(sellerChangeItems).values({
    changeSetId: values.changeSetId,
    action: 'create_offer',
    ...cardColumns(values.card),
    locationId: values.locationId,
    priceAmount: values.priceAmount,
    priceCurrency: values.priceCurrency,
    ...priceUnitToColumns(values.priceUnit),
    sellerComment: values.sellerComment,
    targetOfferId: null,
    expectedOfferRevision: null,
  }).returning({ id: sellerChangeItems.id });
  const item = rows[0];
  if (!item) throw new Error('SellerChangeItem insert did not return a row');
  return item;
}

export async function createOfferManagementChangeItem(database: SellerInputDb, values: {
  changeSetId: string;
  action: SellerOfferManagementAction;
  card: ChangeItemCardFields;
  locationId: string;
  priceAmount: string | null;
  priceCurrency: 'KZT' | null;
  priceUnit: PriceUnit | null;
  sellerComment: string | null;
  targetOfferId: string;
  expectedOfferRevision: number;
  photosSpecified?: boolean;
  previousConfirmedAt?: Date;
}) {
  const rows = await database.insert(sellerChangeItems).values({
    changeSetId: values.changeSetId,
    action: values.action,
    ...cardColumns(values.card),
    locationId: values.locationId,
    priceAmount: values.priceAmount,
    priceCurrency: values.priceCurrency,
    ...priceUnitToColumns(values.priceUnit),
    sellerComment: values.sellerComment,
    targetOfferId: values.targetOfferId,
    expectedOfferRevision: values.expectedOfferRevision,
    photosSpecified: values.photosSpecified ?? false,
    previousConfirmedAt: values.previousConfirmedAt ?? null,
  }).returning({ id: sellerChangeItems.id });
  const item = rows[0];
  if (!item) throw new Error('Seller offer management item insert did not return a row');
  return item;
}

export async function findChangeSetViewByIdAndSeller(database: SellerInputDb, changeSetId: string, sellerId: string, locale: Locale = 'ru'): Promise<SellerChangeSetView | null> {
  const headers = await database.select({
    id: sellerChangeSets.id,
    status: sellerChangeSets.status,
    createdAt: sellerChangeSets.createdAt,
    confirmedAt: sellerChangeSets.confirmedAt,
    sellerId: sellers.id,
    sellerDisplayName: sellers.displayName,
  }).from(sellerChangeSets)
    .innerJoin(sellers, eq(sellerChangeSets.sellerId, sellers.id))
    .where(and(eq(sellerChangeSets.id, changeSetId), eq(sellerChangeSets.sellerId, sellerId)))
    .limit(1);
  const header = headers[0];
  if (!header) return null;

  const rows = await database.select({
    id: sellerChangeItems.id,
    action: sellerChangeItems.action,
    productId: sellerChangeItems.productId,
    title: sellerChangeItems.title,
    cardId: sellerChangeItems.cardId,
    priceOwn: sellerChangeItems.priceOwn,
    packAmount: sellerChangeItems.packAmount,
    packUnit: sellerChangeItems.packUnit,
    wholesalePriceAmount: sellerChangeItems.wholesalePriceAmount,
    wholesaleBatchCount: sellerChangeItems.wholesaleBatchCount,
    wholesaleContainer: sellerChangeItems.wholesaleContainer,
    wholesaleContainerText: sellerChangeItems.wholesaleContainerText,
    wholesalePerContainer: sellerChangeItems.wholesalePerContainer,
    targetOfferId: sellerChangeItems.targetOfferId,
    locationId: locations.id,
    locationName: locations.name,
    locationAddressText: locations.addressText,
    locationType: locations.type,
    priceAmount: sellerChangeItems.priceAmount,
    priceCurrency: sellerChangeItems.priceCurrency,
    priceUnitCode: sellerChangeItems.priceUnitCode,
    priceUnitValue: sellerChangeItems.priceUnitValue,
    sellerComment: sellerChangeItems.sellerComment,
    photosSpecified: sellerChangeItems.photosSpecified,
    resultOfferId: offers.id,
    resultOfferStatus: offers.status,
    resultOfferLastConfirmedAt: offers.lastConfirmedAt,
  }).from(sellerChangeItems)
    .innerJoin(locations, eq(sellerChangeItems.locationId, locations.id))
    .leftJoin(offers, eq(sellerChangeItems.resultOfferId, offers.id))
    .where(eq(sellerChangeItems.changeSetId, changeSetId))
    .orderBy(asc(sellerChangeItems.id));

  const textRows = rows.some((row) => row.action === 'activate_offer') ? await database.select({ result: sellerTextSubmissions.result })
    .from(sellerTextSubmissions).where(and(eq(sellerTextSubmissions.sellerId, sellerId),
      sql`${sellerTextSubmissions.result}->'priceProposals' @> ${JSON.stringify([{ changeSetId }])}::jsonb`)) : [];
  const cardPrices = new Set(textRows.flatMap(({ result }) => (result?.priceProposals ?? [])
    .filter((p) => p.changeSetId === changeSetId).flatMap((p) => p.items.filter((i) => {
      const line = result?.held?.[i.index]?.line;
      return i.action === 'activate_offer' && line && !line.price && !line.priceChoices;
    }).map((i) => i.offerId))));
  const itemPhotos = await findItemPhotoIds(database, rows.map((row) => row.id));
  // Before confirmation an update shows «было → стало»: the target Offer still holds the previous price.
  const targetIds = rows.flatMap((row) => row.targetOfferId ? [row.targetOfferId] : []);
  const targets = header.status === 'proposed' && targetIds.length > 0
    ? await database.select({
      id: offers.id,
      priceAmount: offers.priceAmount,
      priceUnitCode: offers.priceUnitCode,
      priceUnitValue: offers.priceUnitValue,
      packAmount: offers.packAmount,
      packUnit: offers.packUnit,
      wholesalePriceAmount: offers.wholesalePriceAmount,
      wholesaleBatchCount: offers.wholesaleBatchCount,
      wholesaleContainer: offers.wholesaleContainer,
      wholesaleContainerText: offers.wholesaleContainerText,
      wholesalePerContainer: offers.wholesalePerContainer,
    }).from(offers).where(inArray(offers.id, targetIds))
    : [];
  const previous = new Map(targets.map((row) => [row.id, row.priceAmount]));
  // wholesale-price / wholesale-only: «было» of the wholesale line before an update (null = there was none).
  const previousWholesale = new Map(targets.map((row) => {
    const value = wholesaleFromColumns(row);
    const unit = formatPriceUnit(priceUnitFromColumns(row.priceUnitCode, row.priceUnitValue), locale);
    return [row.id, value === null ? null : {
      ...value,
      batch: formatWholesaleBatch(value, unit, locale),
      // The old line keeps its own basis (unit, pack) even when this change switches them.
      unit,
      packLabel: formatPack(packFromColumns(row.packAmount, row.packUnit), locale),
    }] as const;
  }));

  return {
    id: header.id,
    status: header.status,
    createdAt: header.createdAt.toISOString(),
    confirmedAt: header.confirmedAt?.toISOString() ?? null,
    seller: { id: header.sellerId, displayName: header.sellerDisplayName },
    items: rows.map((row) => {
      const unit = priceUnitFromColumns(row.priceUnitCode, row.priceUnitValue);
      const unitLabel = formatPriceUnit(unit, locale);
      const wholesale = wholesaleFromColumns(row);
      return {
      id: row.id,
      action: row.action,
      ...(row.targetOfferId && cardPrices.has(row.targetOfferId) ? { priceFromCard: true } : {}),
      product: { id: row.productId, name: row.title },
      cardId: row.cardId,
      priceOwn: row.priceOwn,
      pack: packFromColumns(row.packAmount, row.packUnit),
      packLabel: formatPack(packFromColumns(row.packAmount, row.packUnit), locale),
      wholesale: wholesale === null ? null : {
        ...wholesale,
        batch: formatWholesaleBatch(wholesale, unitLabel, locale),
        ...(row.priceAmount === null ? { unit: unitLabel, unitChoice: unit } : {}),
      },
      ...(row.targetOfferId && previousWholesale.has(row.targetOfferId) ? { previousWholesale: previousWholesale.get(row.targetOfferId)! } : {}),
      ...(row.targetOfferId && previous.get(row.targetOfferId) ? { previousPriceAmount: previous.get(row.targetOfferId)! } : {}),
      location: { id: row.locationId, name: row.locationName, addressText: row.locationAddressText, type: row.locationType as LocationType },
      price: row.priceAmount === null ? null : {
        amount: row.priceAmount,
        currency: row.priceCurrency as 'KZT',
        unit: unitLabel,
        unitChoice: unit,
      },
      sellerComment: row.sellerComment,
      ...itemPhotosView(row.action, row.photosSpecified, itemPhotos.get(row.id) ?? []),
      resultOffer: row.resultOfferId && row.resultOfferStatus && row.resultOfferLastConfirmedAt ? {
        id: row.resultOfferId,
        status: row.resultOfferStatus as OfferStatus,
        lastConfirmedAt: row.resultOfferLastConfirmedAt.toISOString(),
      } : null,
      };
    }),
  };
}

function itemPhotosView(action: string, photosSpecified: boolean, photoIds: string[]) {
  const setsPhotos = action === 'update_offer' ? photosSpecified : action === 'create_offer' && photoIds.length > 0;
  return setsPhotos ? { photos: photoIds.map((id) => ({ id })) } : {};
}

export async function lockChangeSetByIdAndSeller(database: SellerInputDb, changeSetId: string, sellerId: string) {
  const rows = await database.select({
    id: sellerChangeSets.id,
    sellerId: sellerChangeSets.sellerId,
    status: sellerChangeSets.status,
    createdAt: sellerChangeSets.createdAt,
    confirmedAt: sellerChangeSets.confirmedAt,
    draftId: sellerChangeSets.draftId,
  }).from(sellerChangeSets)
    .where(and(eq(sellerChangeSets.id, changeSetId), eq(sellerChangeSets.sellerId, sellerId)))
    .for('update')
    .limit(1);
  return rows[0] ?? null;
}

export async function lockChangeItems(database: SellerInputDb, changeSetId: string) {
  const rows = await database.select({
    id: sellerChangeItems.id,
    action: sellerChangeItems.action,
    productId: sellerChangeItems.productId,
    title: sellerChangeItems.title,
    cardId: sellerChangeItems.cardId,
    priceOwn: sellerChangeItems.priceOwn,
    packAmount: sellerChangeItems.packAmount,
    packUnit: sellerChangeItems.packUnit,
    wholesalePriceAmount: sellerChangeItems.wholesalePriceAmount,
    wholesaleBatchCount: sellerChangeItems.wholesaleBatchCount,
    wholesaleContainer: sellerChangeItems.wholesaleContainer,
    wholesaleContainerText: sellerChangeItems.wholesaleContainerText,
    wholesalePerContainer: sellerChangeItems.wholesalePerContainer,
    locationId: sellerChangeItems.locationId,
    priceAmount: sellerChangeItems.priceAmount,
    priceCurrency: sellerChangeItems.priceCurrency,
    priceUnitCode: sellerChangeItems.priceUnitCode,
    priceUnitValue: sellerChangeItems.priceUnitValue,
    sellerComment: sellerChangeItems.sellerComment,
    targetOfferId: sellerChangeItems.targetOfferId,
    expectedOfferRevision: sellerChangeItems.expectedOfferRevision,
    resultOfferId: sellerChangeItems.resultOfferId,
    photosSpecified: sellerChangeItems.photosSpecified,
    previousConfirmedAt: sellerChangeItems.previousConfirmedAt,
  }).from(sellerChangeItems)
    .where(eq(sellerChangeItems.changeSetId, changeSetId))
    .orderBy(asc(sellerChangeItems.id))
    .for('update');
  return rows.map(({
    priceUnitCode, priceUnitValue, packAmount, packUnit,
    wholesalePriceAmount, wholesaleBatchCount, wholesaleContainer, wholesaleContainerText, wholesalePerContainer, ...row
  }) => ({
    ...row,
    priceUnit: priceUnitFromColumns(priceUnitCode, priceUnitValue),
    pack: packFromColumns(packAmount, packUnit),
    wholesale: wholesaleFromColumns({ wholesalePriceAmount, wholesaleBatchCount, wholesaleContainer, wholesaleContainerText, wholesalePerContainer }),
  }));
}

export async function linkResultOffer(database: SellerInputDb, itemId: string, offerId: string) {
  return database.update(sellerChangeItems)
    .set({ resultOfferId: offerId })
    .where(and(eq(sellerChangeItems.id, itemId), isNull(sellerChangeItems.resultOfferId)))
    .returning({ id: sellerChangeItems.id });
}

// actuality-words: the confirmation moment remembers the Offer's previous last_confirmed_at, so a reconfirmation can be undone.
export async function recordPreviousConfirmedAt(database: SellerInputDb, itemId: string, previousConfirmedAt: Date) {
  return database.update(sellerChangeItems)
    .set({ previousConfirmedAt })
    .where(and(eq(sellerChangeItems.id, itemId), isNull(sellerChangeItems.previousConfirmedAt)))
    .returning({ id: sellerChangeItems.id });
}

export async function markChangeSetConfirmed(database: SellerInputDb, changeSetId: string, confirmedAt: Date) {
  return database.update(sellerChangeSets)
    .set({ status: 'confirmed', confirmedAt })
    .where(and(eq(sellerChangeSets.id, changeSetId), eq(sellerChangeSets.status, 'proposed')))
    .returning({ id: sellerChangeSets.id });
}

// text-availability: the switch-off items of the given proposals of this Seller, with each proposal's current status.
export async function findDeactivationItems(
  database: Pick<Database, 'select'>,
  sellerId: string,
  changeSetIds: string[],
): Promise<TrackedAvailabilityItem[]> {
  if (changeSetIds.length === 0) return [];
  const rows = await database.select({
    changeSetId: sellerChangeItems.changeSetId,
    changeSetStatus: sellerChangeSets.status,
    offerId: sellerChangeItems.targetOfferId,
    expectedRevision: sellerChangeItems.expectedOfferRevision,
  }).from(sellerChangeItems)
    .innerJoin(sellerChangeSets, eq(sellerChangeSets.id, sellerChangeItems.changeSetId))
    .where(and(
      eq(sellerChangeSets.sellerId, sellerId),
      inArray(sellerChangeSets.id, changeSetIds),
      eq(sellerChangeItems.action, 'deactivate_offer'),
    ));
  return rows.flatMap((row) => (row.offerId !== null && row.expectedRevision !== null
    ? [{ changeSetId: row.changeSetId, changeSetStatus: row.changeSetStatus, offerId: row.offerId, expectedRevision: row.expectedRevision }]
    : []));
}

// text-price-update §3.5: the price items of the given proposals of this Seller, with each proposal's current status.
export async function findPriceUpdateItems(
  database: Pick<Database, 'select'>,
  sellerId: string,
  changeSetIds: string[],
): Promise<(TrackedAvailabilityItem & { priceAmount: string | null; action: 'update_offer' | 'activate_offer' | 'deactivate_offer' })[]> {
  if (changeSetIds.length === 0) return [];
  const rows = await database.select({
    changeSetId: sellerChangeItems.changeSetId,
    changeSetStatus: sellerChangeSets.status,
    offerId: sellerChangeItems.targetOfferId,
    expectedRevision: sellerChangeItems.expectedOfferRevision,
    priceAmount: sellerChangeItems.priceAmount,
    action: sellerChangeItems.action,
  }).from(sellerChangeItems)
    .innerJoin(sellerChangeSets, eq(sellerChangeSets.id, sellerChangeItems.changeSetId))
    .where(and(
      eq(sellerChangeSets.sellerId, sellerId),
      inArray(sellerChangeSets.id, changeSetIds),
      inArray(sellerChangeItems.action, ['update_offer', 'activate_offer', 'deactivate_offer']),
    ));
  return rows.flatMap((row) => (row.offerId !== null && row.expectedRevision !== null
    ? [{ changeSetId: row.changeSetId, changeSetStatus: row.changeSetStatus, offerId: row.offerId, expectedRevision: row.expectedRevision, priceAmount: row.priceAmount, action: row.action as 'update_offer' | 'activate_offer' | 'deactivate_offer' }]
    : []));
}
