import type { SellerOfferView } from '../../../modules/offers/contracts/seller-offer.contract';
import { groupCards, type SellerCard } from './card-model';

// seller-archive §4.3: the archived cards of a Seller, nearest expiry first. A plain module (no client code), so the
// archive screen and the server page of «Ещё» share one derivation.

export type ArchivedCard = SellerCard & { archive: { archivedAt: string; expiresAt: string } };

export function archivedCards(offers: SellerOfferView[]): ArchivedCard[] {
  return groupCards(offers)
    .flatMap((card) => card.lead.archive ? [{ ...card, archive: card.lead.archive }] : [])
    .sort((a, b) => a.archive.expiresAt.localeCompare(b.archive.expiresAt) || a.cardId.localeCompare(b.cardId));
}
