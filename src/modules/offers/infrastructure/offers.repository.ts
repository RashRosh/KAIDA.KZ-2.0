import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { locations } from '../../locations/db/locations.table';
import { sellers } from '../../sellers/db/sellers.table';
import { offerPhotos } from '../db/offer-photos.table';
import { offers } from '../db/offers.table';
import { priceUnitFromColumns, priceUnitToColumns, type PriceUnit } from '../price-unit/price-unit';
import { packFromColumns, type Pack } from '../pack/pack';
import { wholesaleFromColumns, wholesaleToColumns, type Wholesale } from '../wholesale/wholesale';
import { offerTitleSearchText } from '../title/offer-title';

export type OfferWriteDb = Pick<Database, 'insert' | 'select' | 'update'>;

const managementOfferSelection = {
  id: offers.id,
  sellerId: offers.sellerId,
  productId: offers.productId,
  title: offers.title,
  cardId: offers.cardId,
  priceOwn: offers.priceOwn,
  packAmount: offers.packAmount,
  packUnit: offers.packUnit,
  wholesalePriceAmount: offers.wholesalePriceAmount,
  wholesaleBatchCount: offers.wholesaleBatchCount,
  wholesaleContainer: offers.wholesaleContainer,
  wholesaleContainerText: offers.wholesaleContainerText,
  wholesalePerContainer: offers.wholesalePerContainer,
  locationId: offers.locationId,
  priceAmount: offers.priceAmount,
  priceCurrency: offers.priceCurrency,
  priceUnitCode: offers.priceUnitCode,
  priceUnitValue: offers.priceUnitValue,
  sellerComment: offers.sellerComment,
  sellerCommentVersion: offers.sellerCommentVersion,
  status: offers.status,
  lastConfirmedAt: offers.lastConfirmedAt,
  revision: offers.revision,
  createdAt: offers.createdAt,
  updatedAt: offers.updatedAt,
  deletedAt: offers.deletedAt,
};

// seller-archive §5.4: a soft-deleted Offer is gone for the Seller — never listed, matched, locked for a change or edited.
const notDeleted = isNull(offers.deletedAt);

function withPriceUnit<T extends {
  priceUnitCode: string | null; priceUnitValue: string | null; packAmount: string | null; packUnit: string | null;
  wholesalePriceAmount: string | null; wholesaleBatchCount: number | null; wholesaleContainer: string | null;
  wholesaleContainerText: string | null; wholesalePerContainer: string | null;
}>(row: T) {
  const {
    priceUnitCode, priceUnitValue, packAmount, packUnit,
    wholesalePriceAmount, wholesaleBatchCount, wholesaleContainer, wholesaleContainerText, wholesalePerContainer, ...rest
  } = row;
  return {
    ...rest,
    priceUnit: priceUnitFromColumns(priceUnitCode, priceUnitValue),
    pack: packFromColumns(packAmount, packUnit),
    wholesale: wholesaleFromColumns({ wholesalePriceAmount, wholesaleBatchCount, wholesaleContainer, wholesaleContainerText, wholesalePerContainer }),
  };
}

// seller-showcase-editor: shared card fields written together on every Offer of a card.
export type OfferCardFields = {
  title: string;
  productId: string | null;
  cardId: string;
  priceOwn: boolean;
  pack: Pack | null;
  wholesale: Wholesale | null;
};

function sharedCardColumns(card: Omit<OfferCardFields, 'cardId'>) {
  return {
    title: card.title,
    titleSearch: offerTitleSearchText(card.title),
    productId: card.productId,
    priceOwn: card.priceOwn,
    packAmount: card.pack?.amount ?? null,
    packUnit: card.pack?.unit ?? null,
    ...wholesaleToColumns(card.wholesale),
  };
}

export async function createOffer(database: OfferWriteDb, values: {
  card: OfferCardFields;
  sellerId: string;
  locationId: string;
  priceAmount: string | null;
  priceCurrency: 'KZT' | null;
  priceUnit: PriceUnit | null;
  sellerComment: string | null;
  confirmedAt: Date;
}) {
  const rows = await database.insert(offers).values({
    ...sharedCardColumns(values.card),
    cardId: values.card.cardId,
    sellerId: values.sellerId,
    locationId: values.locationId,
    priceAmount: values.priceAmount,
    priceCurrency: values.priceCurrency,
    ...priceUnitToColumns(values.priceUnit),
    sellerComment: values.sellerComment,
    status: 'active',
    lastConfirmedAt: values.confirmedAt,
    createdAt: values.confirmedAt,
    updatedAt: values.confirmedAt,
  }).returning({
    id: offers.id,
    sellerId: offers.sellerId,
    productId: offers.productId,
    locationId: offers.locationId,
    sellerComment: offers.sellerComment,
    sellerCommentVersion: offers.sellerCommentVersion,
    status: offers.status,
    lastConfirmedAt: offers.lastConfirmedAt,
  });
  const offer = rows[0];
  if (!offer) throw new Error('Offer insert did not return a row');
  return offer;
}

export async function findOfferById(database: OfferWriteDb, id: string) {
  const rows = await database.select(managementOfferSelection).from(offers).where(eq(offers.id, id)).limit(1);
  return rows[0] ? withPriceUnit(rows[0]) : null;
}

export async function findOwnedOfferForManagement(database: OfferWriteDb, id: string, sellerId: string) {
  const rows = await database.select({
    ...managementOfferSelection,
    locationSellerId: locations.sellerId,
  }).from(offers)
    .innerJoin(locations, eq(offers.locationId, locations.id))
    .where(and(eq(offers.id, id), eq(offers.sellerId, sellerId), notDeleted))
    .limit(1);
  return rows[0] ? withPriceUnit(rows[0]) : null;
}

export async function lockOfferById(database: OfferWriteDb, id: string) {
  const rows = await database.select(managementOfferSelection)
    .from(offers)
    .where(eq(offers.id, id))
    .for('update')
    .limit(1);
  return rows[0] ? withPriceUnit(rows[0]) : null;
}

export async function listOffersBySeller(database: OfferWriteDb, sellerId: string) {
  const rows = await database.select({
    ...managementOfferSelection,
    locationName: locations.name,
    locationAddressText: locations.addressText,
    locationSellerId: locations.sellerId,
    locationHasGeo: sql<boolean>`${locations.latitude} is not null and ${locations.longitude} is not null`,
  }).from(offers)
    .innerJoin(locations, eq(offers.locationId, locations.id))
    .innerJoin(sellers, eq(offers.sellerId, sellers.id))
    .where(and(eq(offers.sellerId, sellerId), notDeleted))
    .orderBy(asc(offers.createdAt), asc(offers.id));
  return rows.map(withPriceUnit);
}

const managementUpdateReturning = {
  id: offers.id,
  sellerComment: offers.sellerComment,
  sellerCommentVersion: offers.sellerCommentVersion,
  status: offers.status,
  lastConfirmedAt: offers.lastConfirmedAt,
  revision: offers.revision,
  updatedAt: offers.updatedAt,
};

export async function applyOfferUpdateSnapshot(database: OfferWriteDb, values: {
  offerId: string;
  card: Omit<OfferCardFields, 'cardId'>;
  expectedRevision: number;
  priceAmount: string | null;
  priceCurrency: 'KZT' | null;
  priceUnit: PriceUnit | null;
  sellerComment: string | null;
  sellerCommentChanged: boolean;
  confirmationTime: Date;
}) {
  return database.update(offers).set({
    ...sharedCardColumns(values.card),
    priceAmount: values.priceAmount,
    priceCurrency: values.priceCurrency,
    ...priceUnitToColumns(values.priceUnit),
    sellerComment: values.sellerComment,
    sellerCommentVersion: values.sellerCommentChanged
      ? sql`${offers.sellerCommentVersion} + 1`
      : offers.sellerCommentVersion,
    lastConfirmedAt: values.confirmationTime,
    updatedAt: values.confirmationTime,
    revision: sql`${offers.revision} + 1`,
  }).where(and(eq(offers.id, values.offerId), eq(offers.revision, values.expectedRevision)))
    .returning(managementUpdateReturning);
}

export async function applyOfferDeactivation(database: OfferWriteDb, values: {
  offerId: string;
  expectedRevision: number;
  confirmationTime: Date;
}) {
  return database.update(offers).set({
    status: 'inactive',
    updatedAt: values.confirmationTime,
    revision: sql`${offers.revision} + 1`,
  }).where(and(eq(offers.id, values.offerId), eq(offers.revision, values.expectedRevision)))
    .returning(managementUpdateReturning);
}

export async function applyOfferActivation(database: OfferWriteDb, values: {
  offerId: string;
  expectedRevision: number;
  confirmationTime: Date;
  newPrice?: { amount: string; unit: PriceUnit | null; priceOwn: boolean };
}) {
  return database.update(offers).set({
    status: 'active',
    ...(values.newPrice ? {
      priceAmount: values.newPrice.amount,
      priceCurrency: 'KZT',
      ...priceUnitToColumns(values.newPrice.unit),
      priceOwn: values.newPrice.priceOwn,
    } : {}),
    lastConfirmedAt: values.confirmationTime,
    updatedAt: values.confirmationTime,
    revision: sql`${offers.revision} + 1`,
  }).where(and(eq(offers.id, values.offerId), eq(offers.revision, values.expectedRevision)))
    .returning(managementUpdateReturning);
}

// offer-actuality: «Подтвердить актуальность» — only the confirmation time moves; the offer must still be on.
export async function applyOfferReconfirmation(database: OfferWriteDb, values: {
  offerId: string;
  expectedRevision: number;
  confirmationTime: Date;
}) {
  return database.update(offers).set({
    lastConfirmedAt: values.confirmationTime,
    updatedAt: values.confirmationTime,
    revision: sql`${offers.revision} + 1`,
  }).where(and(eq(offers.id, values.offerId), eq(offers.revision, values.expectedRevision), eq(offers.status, 'active')))
    .returning(managementUpdateReturning);
}

// actuality-words: undo of a reconfirmation — restores the previous confirmation time, only for an Offer that still has the
// revision the reconfirmation produced and is still on. Revision moves forward like for every other change.
export async function applyOfferUndoReconfirmation(database: OfferWriteDb, values: {
  offerId: string;
  expectedRevision: number;
  restoredConfirmedAt: Date;
  changeTime: Date;
}) {
  return database.update(offers).set({
    lastConfirmedAt: values.restoredConfirmedAt,
    updatedAt: values.changeTime,
    revision: sql`${offers.revision} + 1`,
  }).where(and(eq(offers.id, values.offerId), eq(offers.revision, values.expectedRevision), eq(offers.status, 'active')))
    .returning(managementUpdateReturning);
}

// All Offers of one card of this Seller, locked for a card-wide change. Soft-deleted Offers are not part of the card any
// more: they are skipped (seller-archive §5.4).
export async function lockCardOffers(database: OfferWriteDb, cardId: string, sellerId: string) {
  const rows = await lockCardOffersIncludingDeleted(database, cardId, sellerId);
  return rows.filter((row) => row.deletedAt === null);
}

// seller-archive: the deletion itself also locks the card's already deleted Offers, so a repeated «Удалить» can report
// the same outcome (idempotent) — same rows, same id order as lockCardOffers.
export async function lockCardOffersIncludingDeleted(database: OfferWriteDb, cardId: string, sellerId: string) {
  const rows = await database.select(managementOfferSelection).from(offers)
    .where(and(eq(offers.cardId, cardId), eq(offers.sellerId, sellerId)))
    .orderBy(asc(offers.id))
    .for('update');
  return rows.map(withPriceUnit);
}

// seller-archive §4.5/§5.3: soft deletion — switched off for good, with the moment and the reason; revision moves on.
export async function applyOfferSoftDeletion(database: OfferWriteDb, values: {
  offerIds: string[];
  reason: 'seller' | 'archive_expiry';
  deletionTime: Date;
}) {
  if (values.offerIds.length === 0) return [];
  return database.update(offers).set({
    status: 'inactive',
    deletedAt: values.deletionTime,
    deletedReason: values.reason,
    updatedAt: values.deletionTime,
    revision: sql`${offers.revision} + 1`,
  }).where(and(inArray(offers.id, values.offerIds), eq(offers.status, 'active'), notDeleted))
    .returning({ id: offers.id });
}

export async function findOfferPhotoIds(database: OfferWriteDb, offerId: string): Promise<string[]> {
  const rows = await database.select({ photoId: offerPhotos.photoId }).from(offerPhotos)
    .where(eq(offerPhotos.offerId, offerId))
    .orderBy(asc(offerPhotos.position));
  return rows.map((row) => row.photoId);
}

export async function findOfferPhotoIdsByOffer(database: OfferWriteDb, offerIds: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (offerIds.length === 0) return result;
  const rows = await database.select({ offerId: offerPhotos.offerId, photoId: offerPhotos.photoId }).from(offerPhotos)
    .where(inArray(offerPhotos.offerId, offerIds))
    .orderBy(asc(offerPhotos.offerId), asc(offerPhotos.position));
  for (const row of rows) result.set(row.offerId, [...(result.get(row.offerId) ?? []), row.photoId]);
  return result;
}

// Replaces the whole ordered list inside the caller's transaction; position 0 is the cover.
export async function replaceOfferPhotos(database: OfferWriteDb & Pick<Database, 'delete'>, offerId: string, photoIds: string[]) {
  await database.delete(offerPhotos).where(eq(offerPhotos.offerId, offerId));
  if (photoIds.length === 0) return;
  await database.insert(offerPhotos).values(photoIds.map((photoId, position) => ({ offerId, photoId, position })));
}
