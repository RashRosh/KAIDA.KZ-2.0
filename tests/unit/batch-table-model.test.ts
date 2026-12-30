import { describe, expect, it } from 'vitest';
import {
  buildBatchSubmitRequest,
  mapBatchServerError,
  validateBatchRows,
  type BatchDraftRow,
} from '../../src/app/seller/_components/batch-table-model';

const LOC_A = '30000000-0000-4000-8000-000000000001';
const LOC_B = '30000000-0000-4000-8000-000000000002';
const OFFER_A = '40000000-0000-4000-8000-000000000001';
const OFFER_B = '40000000-0000-4000-8000-000000000002';

function createRow(overrides: Partial<BatchDraftRow> = {}): BatchDraftRow {
  return {
    key: 1,
    action: 'create_offer',
    offerId: '',
    productName: 'Баранина',
    locationId: LOC_A,
    priceAmount: '4500',
    priceUnit: { code: 'kg', custom: '' },
    sellerComment: '',
    commentOpen: false,
    ...overrides,
  };
}

describe('K-16 batch table model', () => {
  it('routes a single create row to POST /api/seller/change-sets without requiring 2 items', () => {
    const req = buildBatchSubmitRequest([
      createRow({ productName: '  Баранина  ', priceAmount: '4 500,50', sellerComment: 'Свежая' }),
    ]);

    expect(req).toEqual({
      kind: 'single-create',
      endpoint: '/api/seller/change-sets',
      body: {
        productName: 'Баранина',
        locationId: LOC_A,
        price: { amount: '4500.50', unit: { code: 'kg' } },
        sellerComment: 'Свежая',
      },
    });
  });

  it('routes a single manage row to POST /api/seller/offers/:id/change-sets', () => {
    const req = buildBatchSubmitRequest([
      createRow({
        action: 'update_offer',
        offerId: OFFER_A,
        priceAmount: '3900',
        priceUnit: { code: 'piece', custom: '' },
        sellerComment: 'Акция',
      }),
    ]);

    expect(req).toEqual({
      kind: 'single-manage',
      endpoint: `/api/seller/offers/${OFFER_A}/change-sets`,
      body: {
        action: 'update_offer',
        price: { amount: '3900', unit: { code: 'piece' } },
        sellerComment: 'Акция',
      },
    });

    const deactivate = buildBatchSubmitRequest([
      createRow({ action: 'deactivate_offer', offerId: OFFER_B }),
    ]);
    expect(deactivate).toEqual({
      kind: 'single-manage',
      endpoint: `/api/seller/offers/${OFFER_B}/change-sets`,
      body: { action: 'deactivate_offer' },
    });
  });

  it('routes 2+ rows to POST /api/seller/change-sets/batch preserving S12 schema', () => {
    const req = buildBatchSubmitRequest([
      createRow({ key: 1, productName: 'Баранина', locationId: LOC_A, priceAmount: '4400' }),
      createRow({ key: 2, productName: 'Говядина', locationId: LOC_B, priceAmount: '4500', priceUnit: { code: '', custom: '' } }),
    ]);

    expect(req).toEqual({
      kind: 'batch',
      endpoint: '/api/seller/change-sets/batch',
      body: {
        items: [
          {
            action: 'create_offer',
            productName: 'Баранина',
            locationId: LOC_A,
            price: { amount: '4400', unit: { code: 'kg' } },
            sellerComment: '',
          },
          {
            action: 'create_offer',
            productName: 'Говядина',
            locationId: LOC_B,
            price: { amount: '4500', unit: null },
            sellerComment: '',
          },
        ],
      },
    });
  });

  it('reports per-row errors for missing product, missing/invalid price, incomplete custom unit, and missing location', () => {
    const result = validateBatchRows([
      createRow({
        key: 10,
        productName: '   ',
        priceAmount: '',
        priceUnit: { code: 'other', custom: '   ' },
        locationId: '',
      }),
      createRow({
        key: 20,
        productName: 'Говядина',
        priceAmount: '12.345',
        locationId: LOC_A,
      }),
    ], []);

    expect(result.valid).toBe(false);
    expect(result.firstErrorKey).toBe(10);
    expect(result.firstErrorField).toBe('product');
    expect(result.rowErrors[10]).toEqual({
      product: 'batch.rowProductRequired',
      price: 'batch.rowPriceRequired',
      unit: 'unit.customRequired',
      location: 'batch.rowLocationRequired',
    });
    expect(result.rowErrors[20]).toEqual({
      price: 'batch.rowPriceInvalid',
    });
  });

  it('validates manage rows for missing offer, duplicate offer, and activation without price', () => {
    const offers = [
      { id: OFFER_A, price: { amount: '1000' } },
      { id: OFFER_B, price: null },
    ];
    const result = validateBatchRows([
      createRow({ key: 1, action: 'update_offer', offerId: OFFER_A, priceAmount: '1200' }),
      createRow({ key: 2, action: 'deactivate_offer', offerId: OFFER_A }),
      createRow({ key: 3, action: 'activate_offer', offerId: OFFER_B }),
      createRow({ key: 4, action: 'deactivate_offer', offerId: '' }),
    ], offers);

    expect(result.valid).toBe(false);
    expect(result.rowErrors[1]).toBeUndefined();
    expect(result.rowErrors[2]).toEqual({ offer: 'batch.rowOfferDuplicate' });
    expect(result.rowErrors[3]).toEqual({ offer: 'batch.activationPriceRequired' });
    expect(result.rowErrors[4]).toEqual({ offer: 'batch.rowOfferRequired' });
  });

  it('maps server PRODUCT_NOT_FOUND and PRODUCT_AMBIGUOUS to the exact row when itemIndex or single row is known', () => {
    const rows = [
      createRow({ key: 101, productName: 'Баранина' }),
      createRow({ key: 202, productName: 'Несуществующий товар' }),
    ];

    const notFound = mapBatchServerError(rows, { code: 'PRODUCT_NOT_FOUND', itemIndex: 1 });
    expect(notFound.rowErrors).toEqual({ 202: { product: 'batch.errorProductNotFound' } });
    expect(notFound.bannerKey).toBe('batch.errorProductNotFound');
    expect(notFound.focusRowKey).toBe(202);
    expect(notFound.focusField).toBe('product');

    const singleAmbiguous = mapBatchServerError([rows[0]!], { code: 'PRODUCT_AMBIGUOUS' });
    expect(singleAmbiguous.rowErrors).toEqual({ 101: { product: 'batch.errorProductAmbiguous' } });
    expect(singleAmbiguous.bannerKey).toBe('batch.errorProductAmbiguous');
    expect(singleAmbiguous.focusRowKey).toBe(101);
  });
});
