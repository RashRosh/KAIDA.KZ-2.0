import { describe, expect, it } from 'vitest';
import { buildPriceListRows, buildPriceListSubmitRequest, computeRowChange } from '../../src/app/seller/_components/price-list-model';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';

const offer: SellerOfferView = {
  id: 'offer-a',
  product: { id: null, name: 'Tomatoes' },
  cardId: 'card-a',
  revision: 1,
  priceOwn: false,
  pack: null,
  packLabel: null,
  wholesale: null,
  location: { id: 'point-a', name: 'Market', addressText: 'Almaty' },
  price: { amount: '1000', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
  sellerComment: 'Fresh',
  status: 'active',
  lastConfirmedAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
  buyerVisible: true,
  actuality: { days: 0, due: false, stage: 'fresh' },
  removal: null,
};

const [active] = buildPriceListRows([offer]);
const [inactive] = buildPriceListRows([{ ...offer, id: 'offer-b', status: 'inactive' }]);

describe('price list rows', () => {
  it('excludes operator-removed cards and carries display and submission fields', () => {
    const removed: SellerOfferView = {
      ...offer, id: 'removed', removal: { reason: 'other', comment: null, removedAt: offer.updatedAt },
    };
    expect(buildPriceListRows([removed, offer])).toEqual([{
      offerId: 'offer-a', title: 'Tomatoes', locationId: 'point-a', locationName: 'Market',
      packLabel: null, initialActive: true, initialPriceAmount: '1000', priceUnit: { code: 'kg' },
      priceUnitLabel: 'кг', isWholesaleOnly: false, sellerComment: 'Fresh',
    }]);
  });

  it('ignores formatting-only edits and accepts a positive decimal price', () => {
    expect(computeRowChange(active!, { active: true, price: '1000.00' })).toEqual({ kind: 'unchanged' });
    expect(computeRowChange(active!, { active: true, price: '1 250,50' })).toEqual({
      kind: 'update', offerId: 'offer-a', price: { amount: '1250.5', unit: { code: 'kg' } }, sellerComment: 'Fresh',
    });
  });

  it.each(['', '0', '0.00', '-2', 'xyz', '12.345', '1e3'])('marks %j invalid on an active row', (price) => {
    expect(computeRowChange(active!, { active: true, price })).toEqual({ kind: 'invalid' });
  });

  it('submits only deactivation when a row is turned off, even with an invalid price draft', () => {
    expect(computeRowChange(active!, { active: false, price: '' })).toEqual({ kind: 'deactivate', offerId: 'offer-a' });
    expect(computeRowChange(inactive!, { active: false, price: '1500' })).toEqual({ kind: 'unchanged' });
  });

  it('reactivates with a new valid price, or with the current price when unchanged', () => {
    expect(computeRowChange(inactive!, { active: true, price: '1000.00' })).toEqual({ kind: 'activate', offerId: 'offer-b' });
    expect(computeRowChange(inactive!, { active: true, price: '1500' })).toEqual({
      kind: 'activate', offerId: 'offer-b', price: { amount: '1500', unit: { code: 'kg' } },
    });
    expect(computeRowChange(inactive!, { active: true, price: '0' })).toEqual({ kind: 'invalid' });
  });

  it('only switches availability on wholesale-only offers', () => {
    const [row] = buildPriceListRows([{
      ...offer, price: null, status: 'inactive', wholesale: {
        amount: '800', batchCount: 10, container: 'unit', containerText: null, perContainer: null, batch: 'от 10 шт.',
      },
    }]);
    expect(row?.isWholesaleOnly).toBe(true);
    expect(computeRowChange(row!, { active: true, price: '500' })).toEqual({ kind: 'activate', offerId: 'offer-a' });
    expect(computeRowChange({ ...row!, initialActive: true }, { active: false, price: '0' })).toEqual({
      kind: 'deactivate', offerId: 'offer-a',
    });
  });

  it('uses the single endpoint for one edit and batches distinct edit actions', () => {
    const update = {
      kind: 'update', offerId: 'offer-a', price: { amount: '1200', unit: { code: 'kg' } }, sellerComment: 'Fresh',
    } as const;
    const activate = { kind: 'activate', offerId: 'offer-b', price: { amount: '1300', unit: null } } as const;
    const deactivate = { kind: 'deactivate', offerId: 'offer-c' } as const;
    expect(buildPriceListSubmitRequest([update])).toEqual({
      kind: 'single', offerId: 'offer-a', body: { action: 'update_offer', price: update.price, sellerComment: 'Fresh' },
    });
    expect(buildPriceListSubmitRequest([activate])).toEqual({
      kind: 'single', offerId: 'offer-b', body: { action: 'activate_offer', price: activate.price },
    });
    expect(buildPriceListSubmitRequest([update, activate, deactivate])).toEqual({
      kind: 'batch', body: { items: [
        { action: 'update_offer', offerId: 'offer-a', price: update.price, sellerComment: 'Fresh' },
        { action: 'activate_offer', offerId: 'offer-b', price: activate.price },
        { action: 'deactivate_offer', offerId: 'offer-c' },
      ] },
    });
  });
});
