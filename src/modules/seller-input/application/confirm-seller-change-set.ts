import type { Database } from '../../../db/client';
import { lockCards } from '../../moderation/infrastructure/card-lock';
import { getDatabase } from '../../../db/client';
import {
  applyOfferActivation,
  applyOfferReconfirmation,
  applyOfferUndoReconfirmation,
  applyOfferDeactivation,
  applyOfferUpdateSnapshot,
  createOffer,
  findOfferById,
  lockOfferById,
  replaceOfferPhotos,
} from '../../offers/infrastructure/offers.repository';
import { assertPhotosOwnedBy } from './assert-photos-owned';
import { CardRemovedByOperatorError } from '../../moderation/contracts/moderation.contract';
import { clearRemovals, lockActiveRemovals } from '../../moderation/infrastructure/moderation.repository';
import { removeDraftById } from '../../offers/drafts/offer-drafts';
import {
  deleteUnconfirmedDraftChangeSets,
  lockTextSubmissionForProposal,
  findSellerDraftsByIds,
  lockTextSubmissionForSingleDraftChangeSet,
  recordPublishedTextDraft,
} from '../../seller-text-input/infrastructure/text-submissions.repository';
import { systemClock, type Clock } from '../../offers/lifecycle/offer-lifecycle';
import {
  disabledSellerCommentTranslationScheduler,
  type PublishedSellerComment,
  type ScheduleSellerCommentTranslations,
} from '../../offers/translation/seller-comment-translator';
import { readActualityPolicy } from '../../offers/actuality/actuality';
import { samePriceUnit } from '../../offers/price-unit/price-unit';
import { findSellerByOwner } from '../../sellers/infrastructure/sellers.repository';
import {
  ChangeSetNotFoundError,
  OfferAlreadyInactiveError,
  OfferChangedError,
  OfferNotFoundError,
  OfferPriceRequiredError,
  SellerInputInvariantError,
  SellerRequiredError,
  UndoWouldHideError,
  type SellerChangeSetView,
} from '../contracts/seller-change-set.contract';
import {
  findChangeSetViewByIdAndSeller,
  findItemPhotoIds,
  findOwnedLocation,
  linkResultOffer,
  lockChangeItems,
  lockChangeSetByIdAndSeller,
  markChangeSetConfirmed,
  recordPreviousConfirmedAt,
} from '../infrastructure/seller-change-sets.repository';

type LockedOffer = NonNullable<Awaited<ReturnType<typeof lockOfferById>>>;
type LockedItem = Awaited<ReturnType<typeof lockChangeItems>>[number];

function hasRetailOrWholesalePrice(row: { priceAmount: string | null; priceCurrency: string | null; wholesale: unknown }): boolean {
  if (row.priceAmount !== null) return row.priceCurrency === 'KZT';
  return row.priceCurrency === null && row.wholesale !== null;
}

function assertPricedItem(item: LockedItem) {
  if (!hasRetailOrWholesalePrice(item)) {
    throw new OfferPriceRequiredError();
  }
}

async function loadFinalView(
  database: Parameters<typeof findChangeSetViewByIdAndSeller>[0],
  changeSetId: string,
  sellerId: string,
): Promise<SellerChangeSetView> {
  const view = await findChangeSetViewByIdAndSeller(database, changeSetId, sellerId);
  if (!view || view.items.length < 1 || view.items.some((item) => !item.resultOffer)) {
    throw new SellerInputInvariantError('Применённый Seller Change Set не удалось восстановить из базы.');
  }
  return view;
}

async function validateConfirmedItems(
  database: Parameters<typeof findOfferById>[0],
  sellerId: string,
  items: Awaited<ReturnType<typeof lockChangeItems>>,
) {
  for (const item of items) {
    if (!item.resultOfferId) {
      throw new SellerInputInvariantError('Confirmed Seller Change Set содержит Item без result_offer_id.');
    }
    if (item.action !== 'create_offer' && item.resultOfferId !== item.targetOfferId) {
      throw new SellerInputInvariantError('Confirmed management Item связан не с target Offer.');
    }
    const resultOffer = await findOfferById(database, item.resultOfferId);
    if (!resultOffer || resultOffer.sellerId !== sellerId) {
      throw new SellerInputInvariantError('Result Offer подтверждённого Seller Change Set не существует или больше не принадлежит Seller.');
    }
  }
}

export async function confirmSellerChangeSet(
  ownerUserId: string,
  changeSetId: string,
  dependencies: {
    database?: Database;
    clock?: Clock;
    scheduleCommentTranslations?: ScheduleSellerCommentTranslations;
  } = {},
): Promise<SellerChangeSetView> {
  const database = dependencies.database ?? getDatabase();
  const clock = dependencies.clock ?? systemClock;
  const scheduleCommentTranslations = dependencies.scheduleCommentTranslations
    ?? disabledSellerCommentTranslationScheduler;

  const result = await database.transaction(async (tx) => {
    const seller = await findSellerByOwner(tx, ownerUserId);
    if (!seller) throw new SellerRequiredError();

    // Proposal creation, expiry and both draft confirmation paths take the submission lock first.
    const textProposal = await lockTextSubmissionForProposal(tx, seller.id, changeSetId);
    const batchDraftProposal = textProposal?.draftProposal;
    if (!textProposal) await lockTextSubmissionForSingleDraftChangeSet(tx, seller.id, changeSetId);
    const changeSet = await lockChangeSetByIdAndSeller(tx, changeSetId, seller.id);
    if (!changeSet) throw new ChangeSetNotFoundError();

    const items = await lockChangeItems(tx, changeSet.id);
    if (items.length < 1) {
      throw new SellerInputInvariantError('Seller Change Set должен содержать хотя бы один Item.');
    }

    if (changeSet.status === 'confirmed') {
      await validateConfirmedItems(tx, seller.id, items);
      return { view: await loadFinalView(tx, changeSet.id, seller.id), comments: [] as PublishedSellerComment[] };
    }

    if (textProposal && textProposal.expiresAt.getTime() <= clock().getTime()) throw new OfferChangedError();
    if (batchDraftProposal) {
      const { draftIds, draftUpdatedAts } = batchDraftProposal;
      const drafts = await findSellerDraftsByIds(tx, seller.id, draftIds, true);
      if (drafts.length !== draftIds.length
        || drafts.some((draft) => draft.updatedAt.toISOString() !== draftUpdatedAts[draft.id])) {
        throw new OfferChangedError();
      }
    }

    await lockCards(tx, items.map(item => item.cardId));
    const targetIds = new Set<string>();
    for (const item of items) {
      if (item.action === 'create_offer') {
        if (item.targetOfferId !== null || item.expectedOfferRevision !== null) {
          throw new SellerInputInvariantError('create_offer Item не должен содержать target Offer или expected revision.');
        }
        if (item.resultOfferId !== null) {
          throw new SellerInputInvariantError('Proposed create_offer Item уже содержит result_offer_id.');
        }
        assertPricedItem(item);
        continue;
      }

      if (!item.targetOfferId || item.expectedOfferRevision === null) {
        throw new SellerInputInvariantError('Management Item не содержит target Offer или expected revision.');
      }
      if (item.resultOfferId !== null) {
        throw new SellerInputInvariantError('Proposed management Item уже содержит result_offer_id.');
      }
      if (targetIds.has(item.targetOfferId)) {
        throw new SellerInputInvariantError('Seller Change Set содержит несколько management Items для одного Offer.');
      }
      targetIds.add(item.targetOfferId);
    }

    const lockedOffers = new Map<string, LockedOffer>();
    for (const targetOfferId of [...targetIds].sort()) {
      const targetOffer = await lockOfferById(tx, targetOfferId);
      if (!targetOffer) {
        throw new SellerInputInvariantError('Target Offer Seller Change Set не существует.');
      }
      // seller-archive §5.4: a ChangeSet proposed before «Удалить» can never change (or switch on) the deleted Offer.
      if (targetOffer.deletedAt !== null) throw new OfferNotFoundError();
      lockedOffers.set(targetOfferId, targetOffer);
    }

    for (const item of items) {
      if (item.action === 'create_offer') {
        const location = await findOwnedLocation(tx, item.locationId, seller.id);
        if (!location) {
          throw new SellerInputInvariantError('Location Seller Change Set больше не принадлежит Seller.');
        }
        continue;
      }

      const targetOffer = lockedOffers.get(item.targetOfferId!);
      if (!targetOffer) {
        throw new SellerInputInvariantError('Target Offer не был заблокирован для confirmation.');
      }
      if (targetOffer.sellerId !== seller.id) {
        throw new SellerInputInvariantError('Target Offer больше не принадлежит Seller.');
      }
      if (targetOffer.cardId !== item.cardId || targetOffer.locationId !== item.locationId) {
        throw new SellerInputInvariantError('Карточка или Location target Offer не совпадает с сохранённым proposal.');
      }
      const location = await findOwnedLocation(tx, targetOffer.locationId, seller.id);
      if (!location) {
        throw new SellerInputInvariantError('Location target Offer больше не принадлежит Seller.');
      }
      if (targetOffer.revision !== item.expectedOfferRevision) {
        throw new OfferChangedError();
      }
      if (item.action === 'deactivate_offer' && targetOffer.status !== 'active') {
        throw new SellerInputInvariantError('Deactivate proposal ожидает active target Offer на своей revision.');
      }
      // offer-actuality: a switched-off offer is confirmed by switching it on, not by «Подтвердить актуальность».
      if ((item.action === 'reconfirm_offer' || item.action === 'undo_reconfirm_offer') && targetOffer.status !== 'active') {
        throw new OfferAlreadyInactiveError();
      }
      if (item.action === 'undo_reconfirm_offer' && !item.previousConfirmedAt) {
        throw new SellerInputInvariantError('Undo Item не содержит время для восстановления.');
      }
      assertPricedItem(item);
      if (item.action === 'activate_offer' && !hasRetailOrWholesalePrice(targetOffer)) {
        throw new OfferPriceRequiredError();
      }
    }

    // Photos are re-checked at confirm: ownership is part of the proposal's validity, like its Location.
    const itemPhotos = await findItemPhotoIds(tx, items.map((item) => item.id));
    for (const item of items) {
      if (item.photosSpecified && item.action !== 'update_offer') {
        throw new SellerInputInvariantError('photos_specified допустим только у update_offer Item.');
      }
      await assertPhotosOwnedBy(tx, itemPhotos.get(item.id) ?? [], ownerUserId);
    }

    // operator-post-check: an operator removal of a touched card. A ChangeSet proposed before the removal is stale;
    // one proposed after it republishes the card (clears the removal); switching a removed card on is refused.
    const removals = await lockActiveRemovals(tx, items.map((item) => item.cardId));
    const removedCards = new Set(removals.map((removal) => removal.cardId));
    if (items.some((item) => (item.action === 'activate_offer' || item.action === 'reconfirm_offer' || item.action === 'undo_reconfirm_offer') && removedCards.has(item.cardId))) {
      throw new CardRemovedByOperatorError();
    }
    const republishedCards = new Set(items
      .filter((item) => item.action === 'create_offer' || item.action === 'update_offer')
      .map((item) => item.cardId));
    const clearing = removals.filter((removal) => republishedCards.has(removal.cardId));
    if (clearing.some((removal) => changeSet.createdAt <= removal.removedAt)) {
      throw new OfferChangedError();
    }

    const confirmationTime = clock();
    const comments: PublishedSellerComment[] = [];
    await clearRemovals(tx, clearing.map((removal) => removal.id), changeSet.id, confirmationTime);

    for (const item of items) {
      assertPricedItem(item);
      const priceCurrency = item.priceAmount === null ? null : 'KZT' as const;
      if (item.action === 'create_offer') {
        const offer = await createOffer(tx, {
          card: { title: item.title, productId: item.productId, cardId: item.cardId, priceOwn: item.priceOwn, pack: item.pack, wholesale: item.wholesale },
          sellerId: seller.id,
          locationId: item.locationId,
          priceAmount: item.priceAmount,
          priceCurrency,
          priceUnit: item.priceUnit,
          sellerComment: item.sellerComment,
          confirmedAt: confirmationTime,
        });
        if (offer.sellerComment) {
          comments.push({
            offerId: offer.id,
            commentVersion: offer.sellerCommentVersion,
            comment: offer.sellerComment,
          });
        }
        await replaceOfferPhotos(tx, offer.id, itemPhotos.get(item.id) ?? []);
        const linked = await linkResultOffer(tx, item.id, offer.id);
        if (linked.length !== 1) throw new SellerInputInvariantError('Result Offer не удалось связать с create_offer Item.');
        continue;
      }

      const targetOffer = lockedOffers.get(item.targetOfferId!)!;
      let applied: Awaited<ReturnType<typeof applyOfferUpdateSnapshot>>;

      if (item.action === 'update_offer') {
        applied = await applyOfferUpdateSnapshot(tx, {
          offerId: targetOffer.id,
          card: { title: item.title, productId: item.productId, priceOwn: item.priceOwn, pack: item.pack, wholesale: item.wholesale },
          expectedRevision: item.expectedOfferRevision!,
          priceAmount: item.priceAmount,
          priceCurrency,
          priceUnit: item.priceUnit,
          sellerComment: item.sellerComment,
          sellerCommentChanged: item.sellerComment !== targetOffer.sellerComment,
          confirmationTime,
        });
      } else if (item.action === 'deactivate_offer') {
        applied = await applyOfferDeactivation(tx, {
          offerId: targetOffer.id,
          expectedRevision: item.expectedOfferRevision!,
          confirmationTime,
        });
      } else if (item.action === 'reconfirm_offer') {
        applied = await applyOfferReconfirmation(tx, {
          offerId: targetOffer.id,
          expectedRevision: item.expectedOfferRevision!,
          confirmationTime,
        });
        // actuality-words: remember the time this confirmation replaced, so it can be undone.
        if (applied.length === 1) await recordPreviousConfirmedAt(tx, item.id, targetOffer.lastConfirmedAt);
      } else if (item.action === 'undo_reconfirm_offer') {
        const restored = item.previousConfirmedAt!;
        // An undo never hides a card from buyers: past the hidden threshold the confirmation stays.
        if (confirmationTime.getTime() - restored.getTime() >= readActualityPolicy().hiddenHours * 3_600_000) throw new UndoWouldHideError();
        applied = await applyOfferUndoReconfirmation(tx, {
          offerId: targetOffer.id,
          expectedRevision: item.expectedOfferRevision!,
          restoredConfirmedAt: restored,
          changeTime: confirmationTime,
        });
      } else {
        applied = await applyOfferActivation(tx, {
          offerId: targetOffer.id,
          expectedRevision: item.expectedOfferRevision!,
          confirmationTime,
          ...(item.priceAmount !== null && (targetOffer.priceAmount === null
            || Number(item.priceAmount) !== Number(targetOffer.priceAmount)
            || !samePriceUnit(item.priceUnit, targetOffer.priceUnit))
            ? { newPrice: { amount: item.priceAmount, unit: item.priceUnit, priceOwn: item.priceOwn } } : {}),
        });
      }

      if (applied.length !== 1) {
        throw new OfferChangedError();
      }

      if (item.action === 'update_offer' && item.photosSpecified) {
        await replaceOfferPhotos(tx, targetOffer.id, itemPhotos.get(item.id) ?? []);
      }

      const appliedOffer = applied[0]!;
      if (item.action === 'update_offer' && item.sellerComment !== targetOffer.sellerComment && appliedOffer.sellerComment) {
        comments.push({
          offerId: appliedOffer.id,
          commentVersion: appliedOffer.sellerCommentVersion,
          comment: appliedOffer.sellerComment,
        });
      }

      const linked = await linkResultOffer(tx, item.id, targetOffer.id);
      if (linked.length !== 1) throw new SellerInputInvariantError('Result Offer не удалось связать с management Change Item.');
    }

    const confirmed = await markChangeSetConfirmed(tx, changeSet.id, confirmationTime);
    if (confirmed.length !== 1) throw new SellerInputInvariantError('Change Set не удалось перевести в confirmed.');
    if (batchDraftProposal) {
      // Consuming a draft must not leave an older individual proposal confirmable after its draft_id is cleared.
      await deleteUnconfirmedDraftChangeSets(tx, seller.id, batchDraftProposal.draftIds);
      for (const draftId of batchDraftProposal.draftIds) {
        await recordPublishedTextDraft(tx, seller.id, draftId);
        await removeDraftById(tx, draftId, seller.id);
      }
    } else if (changeSet.draftId) {
      // seller-ai-text-real-parser §16: a text-input review can tell a published draft from a deleted one.
      await recordPublishedTextDraft(tx, seller.id, changeSet.draftId);
      await removeDraftById(tx, changeSet.draftId, seller.id);
    }

    return { view: await loadFinalView(tx, changeSet.id, seller.id), comments };
  });

  if (result.comments.length > 0) {
    // Translation is best effort: neither a synchronous throw nor a rejection may fail the confirmed ChangeSet.
    try {
      void Promise.resolve(scheduleCommentTranslations(result.comments)).catch(() => {
        console.error('Seller comment translation scheduling failed');
      });
    } catch {
      console.error('Seller comment translation scheduling failed');
    }
  }

  return result.view;
}
