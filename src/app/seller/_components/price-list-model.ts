import type { SellerOfferView } from '@/modules/offers/contracts/seller-offer.contract';
import { canonicalDecimal } from '@/modules/offers/wholesale/wholesale';
import {
  SELLER_INPUT_PRICE_AMOUNT_PATTERN,
  type SellerBatchChangeSetCreateInput,
  type SellerOfferChangeInput,
} from '@/modules/seller-input/contracts/seller-change-set.contract';
import { normalizeQuickPriceInput } from '../_kaida/quick-price-toggle';

export type PriceListRow = {
  offerId: string;
  title: string;
  locationId: string;
  locationName: string;
  packLabel: string | null;
  initialActive: boolean;
  initialPriceAmount: string | null;
  priceUnit: NonNullable<SellerOfferView['price']>['unitChoice'];
  priceUnitLabel: string | null;
  isWholesaleOnly: boolean;
  sellerComment: string | null;
};

export type PriceListDraft = { active: boolean; price: string };
type Price = Extract<SellerOfferChangeInput, { action: 'update_offer' }>['price'];
type PriceListChange = { offerId: string } & (
  | { kind: 'deactivate' }
  | { kind: 'activate'; price?: Price }
  | { kind: 'update'; price: Price; sellerComment: string | null }
);

export function buildPriceListRows(offers: SellerOfferView[]): PriceListRow[] {
  return offers.filter((offer) => !offer.removal).map((offer) => ({
    offerId: offer.id,
    title: offer.product.name,
    locationId: offer.location.id,
    locationName: offer.location.name,
    packLabel: offer.packLabel,
    initialActive: offer.status === 'active',
    initialPriceAmount: offer.price?.amount ?? null,
    priceUnit: offer.price?.unitChoice ?? offer.wholesale?.unitChoice ?? null,
    priceUnitLabel: offer.price?.unit ?? offer.wholesale?.unit ?? null,
    isWholesaleOnly: offer.price === null && offer.wholesale !== null,
    sellerComment: offer.sellerComment,
  }));
}

export function computeRowChange(row: PriceListRow, draft: PriceListDraft): PriceListChange | { kind: 'unchanged' } | { kind: 'invalid' } {
  const { offerId, initialActive, initialPriceAmount } = row;
  if (!draft.active) return initialActive ? { kind: 'deactivate', offerId } : { kind: 'unchanged' };

  let price: Price | undefined;
  if (!row.isWholesaleOnly) {
    const normalized = normalizeQuickPriceInput(draft.price);
    if (!SELLER_INPUT_PRICE_AMOUNT_PATTERN.test(normalized) || Number(normalized) <= 0) return { kind: 'invalid' };
    const amount = canonicalDecimal(normalized);
    if (initialPriceAmount === null || amount !== canonicalDecimal(initialPriceAmount)) price = { amount, unit: row.priceUnit };
  }

  if (!initialActive) return { kind: 'activate', offerId, ...(price ? { price } : {}) };
  if (price) return { kind: 'update', offerId, price, sellerComment: row.sellerComment };
  return { kind: 'unchanged' };
}

function offerBody(change: PriceListChange): SellerOfferChangeInput {
  if (change.kind === 'deactivate') return { action: 'deactivate_offer' };
  if (change.kind === 'activate') return { action: 'activate_offer', ...(change.price ? { price: change.price } : {}) };
  return { action: 'update_offer', price: change.price, sellerComment: change.sellerComment };
}

export function buildPriceListSubmitRequest(changes: readonly PriceListChange[]):
  | { kind: 'single'; offerId: string; body: SellerOfferChangeInput }
  | { kind: 'batch'; body: SellerBatchChangeSetCreateInput } {
  const [first] = changes;
  if (!first) throw new Error('No price list changes to submit');
  if (changes.length === 1) return { kind: 'single', offerId: first.offerId, body: offerBody(first) };
  return { kind: 'batch', body: { items: changes.map((change) => ({ ...offerBody(change), offerId: change.offerId })) } };
}
