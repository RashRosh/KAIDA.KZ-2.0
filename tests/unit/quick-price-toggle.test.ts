import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyQuickDeactivate, applyQuickPrice, canQuickDeactivate, canQuickEditPrice,
  normalizeQuickPriceInput, undoQuickDeactivate, validateQuickPrice,
} from '../../src/app/seller/_kaida/quick-price-toggle';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';

const offer: SellerOfferView = {
  id: 'offer-1',
  cardId: 'card-1',
  revision: 7,
  priceOwn: false,
  product: { id: null, name: 'Товар' },
  pack: null,
  packLabel: null,
  wholesale: null,
  location: { id: 'point-1', name: 'Точка А', addressText: 'Улица 1' },
  price: { amount: '1450.00', currency: 'KZT', unit: null, unitChoice: null },
  sellerComment: null,
  status: 'active',
  lastConfirmedAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
  buyerVisible: true,
  actuality: { days: 0, stage: 'fresh', due: false },
  removal: null,
};

const proposalPath = `/api/seller/offers/${offer.id}`;
const confirmPath = '/api/seller/change-sets/change-1/confirm';
const proposal = () => Response.json({ changeSet: { id: 'change-1' } }, { status: 201 });
const conflict = (code: string) => Response.json({ error: { code } }, { status: 409 });

function mockFetch(...responses: Response[]) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('quick price input', () => {
  it('accepts a grouped price with a decimal comma', () => {
    expect(normalizeQuickPriceInput(' 1\u00a0600,50 ')).toBe('1600.50');
    expect(validateQuickPrice(' 1 600,50 ', '1450.00')).toEqual({ ok: true, normalized: '1600.50' });
  });

  it('rejects an unchanged amount regardless of decimal formatting', () => {
    expect(validateQuickPrice('1450', '1450.00')).toEqual({ ok: false, reason: 'unchanged' });
  });

  it.each(['', ' \t\u00a0'])('reports a missing price for %j', (raw) => {
    expect(validateQuickPrice(raw, '1450')).toEqual({ ok: false, reason: 'empty' });
  });

  it.each(['0', '0,00', '-10', '12.345', '1e3', '1,2.3', '2000000000000'])('rejects invalid price %j', (raw) => {
    expect(validateQuickPrice(raw, '1450')).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('quick action eligibility', () => {
  it('allows both actions for an active retail offer', () => {
    expect(canQuickEditPrice(offer, null)).toBe(true);
    expect(canQuickDeactivate(offer, null)).toBe(true);
  });

  it('allows only deactivation for an active wholesale-only offer', () => {
    const wholesaleOnly = { ...offer, price: null };
    expect(canQuickEditPrice(wholesaleOnly, null)).toBe(false);
    expect(canQuickDeactivate(wholesaleOnly, null)).toBe(true);
  });

  it('blocks quick actions for inactive and operator-removed offers', () => {
    const inactive = { ...offer, status: 'inactive' as const };
    expect(canQuickEditPrice(inactive, null)).toBe(false);
    expect(canQuickDeactivate(inactive, null)).toBe(false);
    expect(canQuickEditPrice(offer, { reason: 'operator removal' })).toBe(false);
    expect(canQuickDeactivate(offer, { reason: 'operator removal' })).toBe(false);
  });
});

describe('quick price changes', () => {
  it.each(['1600.50', null])('proposes and confirms the price change to %j', async (price) => {
    const fetchMock = mockFetch(proposal(), Response.json({}));

    await expect(applyQuickPrice(offer, price)).resolves.toEqual({ ok: true, price });
    expect(fetchMock.mock.calls).toEqual([
      [`${proposalPath}/price-change-sets`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 7, price }) }],
      [confirmPath, { method: 'POST' }],
    ]);
  });

  it.each([
    ['OFFER_CHANGED', 'conflict'],
    ['WHOLESALE_REVIEW_REQUIRED', 'wholesale'],
    ['CARD_REMOVED_BY_OPERATOR', 'removed'],
    ['UNKNOWN', 'error'],
  ])('stops before confirmation when the proposal returns %s', async (code, reason) => {
    const fetchMock = mockFetch(conflict(code));
    await expect(applyQuickPrice(offer, '1600')).resolves.toEqual({ ok: false, reason });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([['OFFER_CHANGED', 'conflict'], ['WHOLESALE_REVIEW_REQUIRED', 'error']])('handles %s from confirmation', async (code, reason) => {
    mockFetch(proposal(), conflict(code));
    await expect(applyQuickPrice(offer, '1600')).resolves.toEqual({ ok: false, reason });
  });

  it('returns an error when the price proposal request fails', async () => {
    mockFetch().mockRejectedValueOnce(new TypeError('offline'));
    await expect(applyQuickPrice(offer, '1600')).resolves.toEqual({ ok: false, reason: 'error' });
  });
});

describe.each([
  ['deactivate_offer', () => applyQuickDeactivate(offer)],
  ['activate_offer', () => undoQuickDeactivate(offer.id)],
] as const)('quick toggle %s', (action, toggle) => {
  it('proposes and confirms the action for the selected offer', async () => {
    const fetchMock = mockFetch(proposal(), Response.json({}));

    await expect(toggle()).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls).toEqual([
      [`${proposalPath}/change-sets`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) }],
      [confirmPath, { method: 'POST' }],
    ]);
  });

  it('stops before confirmation if the proposal fails', async () => {
    const fetchMock = mockFetch(conflict('OFFER_CHANGED'));
    await expect(toggle()).resolves.toEqual({ ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns an error if confirmation fails', async () => {
    mockFetch(proposal(), conflict('OFFER_CHANGED'));
    await expect(toggle()).resolves.toEqual({ ok: false });
  });
});
