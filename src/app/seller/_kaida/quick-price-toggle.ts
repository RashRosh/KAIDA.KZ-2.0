import type { SellerOfferView } from '../../../modules/offers/contracts/seller-offer.contract';
import { SELLER_INPUT_PRICE_AMOUNT_PATTERN } from '../../../modules/seller-input/contracts/seller-change-set.contract';

export function normalizeQuickPriceInput(raw: string): string {
  return raw.replace(/\s/g, '').replaceAll(',', '.');
}

type QuickPriceValidation = { ok: true; normalized: string } | { ok: false; reason: 'empty' | 'invalid' | 'unchanged' };

export function validateQuickPrice(raw: string, currentAmount: string): QuickPriceValidation {
  const normalized = normalizeQuickPriceInput(raw);
  if (!normalized) return { ok: false, reason: 'empty' };
  const amount = Number(normalized);
  if (!SELLER_INPUT_PRICE_AMOUNT_PATTERN.test(normalized) || amount <= 0) return { ok: false, reason: 'invalid' };
  if (amount === Number(currentAmount)) return { ok: false, reason: 'unchanged' };
  return { ok: true, normalized };
}

export function canQuickEditPrice(offer: SellerOfferView, removal: unknown): boolean {
  return canQuickDeactivate(offer, removal) && offer.price !== null;
}

export function canQuickDeactivate(offer: SellerOfferView, removal: unknown): boolean {
  return offer.status === 'active' && !removal;
}

function proposeChange(path: string, body: object) {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function confirmChange(proposal: Response): Promise<Response | null> {
  const result = await proposal.json() as { changeSet?: { id: string } } | null;
  if (!result?.changeSet?.id) return null;
  return fetch(`/api/seller/change-sets/${result.changeSet.id}/confirm`, { method: 'POST' });
}

async function conflictCode(response: Response): Promise<string | undefined> {
  if (response.status !== 409) return undefined;
  const result = await response.json() as { error?: { code?: string } } | null;
  return result?.error?.code;
}

type QuickPriceResult = { ok: true; price: string | null }
  | { ok: false; reason: 'conflict' | 'wholesale' | 'removed' | 'error' };

export async function applyQuickPrice(offer: SellerOfferView, nextPrice: string | null): Promise<QuickPriceResult> {
  try {
    const proposal = await proposeChange(`/api/seller/offers/${offer.id}/price-change-sets`, {
      revision: offer.revision,
      price: nextPrice,
    });
    if (!proposal.ok) {
      switch (await conflictCode(proposal)) {
        case 'OFFER_CHANGED': return { ok: false, reason: 'conflict' };
        case 'WHOLESALE_REVIEW_REQUIRED': return { ok: false, reason: 'wholesale' };
        case 'CARD_REMOVED_BY_OPERATOR': return { ok: false, reason: 'removed' };
        default: return { ok: false, reason: 'error' };
      }
    }
    const confirmation = await confirmChange(proposal);
    if (confirmation?.ok) return { ok: true, price: nextPrice };
    if (confirmation && await conflictCode(confirmation) === 'OFFER_CHANGED') return { ok: false, reason: 'conflict' };
    return { ok: false, reason: 'error' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

type QuickToggleResult = { ok: true } | { ok: false };

async function applyQuickToggle(offerId: string, action: 'deactivate_offer' | 'activate_offer'): Promise<QuickToggleResult> {
  try {
    const proposal = await proposeChange(`/api/seller/offers/${offerId}/change-sets`, { action });
    if (proposal.ok && (await confirmChange(proposal))?.ok) return { ok: true };
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export function applyQuickDeactivate(offer: SellerOfferView): Promise<QuickToggleResult> {
  return applyQuickToggle(offer.id, 'deactivate_offer');
}

export function undoQuickDeactivate(offerId: string): Promise<QuickToggleResult> {
  return applyQuickToggle(offerId, 'activate_offer');
}
