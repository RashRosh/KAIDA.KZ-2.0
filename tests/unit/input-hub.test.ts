import { describe, expect, it } from 'vitest';
import {
  availableSellerInputMethods,
  buildConfirmEditHref,
  isSafeSellerReopen,
  orderSellerInputMethods,
  readLastSellerInputMethod,
  safeCardConfirmBack,
  safeSellerBack,
  saveLastSellerInputMethod,
  SELLER_INPUT_METHOD_KEY,
} from '../../src/app/seller/_components/input-hub';

describe('S-INPUT-HUB helper', () => {
  it('lists only working input methods without fake AI stubs', () => {
    expect(availableSellerInputMethods(false)).toEqual(['manual']);
    expect(availableSellerInputMethods(true)).toEqual(['manual', 'text']);
  });

  it('offers the price list when the showcase has an editable offer', () => {
    expect(availableSellerInputMethods(false, { hasEditableOffers: true })).toEqual(['manual', 'price-list']);
    expect(availableSellerInputMethods(true, { hasEditableOffers: true })).toEqual(['manual', 'text', 'price-list']);
    expect(availableSellerInputMethods(true, { hasEditableOffers: false })).toEqual(['manual', 'text']);
  });

  it('keeps the list unchanged while photo input is off (seller-photo-input)', () => {
    expect(availableSellerInputMethods(true, { hasEditableOffers: true, voiceInputEnabled: true, photoInputEnabled: false }))
      .toEqual(['manual', 'text', 'voice', 'price-list']);
    expect(availableSellerInputMethods(false, { photoInputEnabled: true })).toEqual(['manual']);
  });

  it('offers non-AI batch creation on showcase only while text input is off (PH5b)', () => {
    expect(availableSellerInputMethods(false, { allowBatchCreate: true })).toEqual(['manual', 'batch']);
    expect(availableSellerInputMethods(false, { allowBatchCreate: true, hasEditableOffers: true }))
      .toEqual(['manual', 'batch', 'price-list']);
    expect(availableSellerInputMethods(true, { allowBatchCreate: true })).toEqual(['manual', 'text']);
    expect(availableSellerInputMethods(true, { allowBatchCreate: true, hasEditableOffers: true }))
      .toEqual(['manual', 'text', 'price-list']);
  });

  it('orders methods with the remembered choice first and ignores unavailable/unknown choices', () => {
    expect(orderSellerInputMethods(['manual', 'text'], null)).toEqual({
      methods: ['manual', 'text'],
      remembered: null,
    });
    expect(orderSellerInputMethods(['manual', 'text'], 'text')).toEqual({
      methods: ['text', 'manual'],
      remembered: 'text',
    });
    expect(orderSellerInputMethods(['manual', 'text'], 'manual')).toEqual({
      methods: ['manual', 'text'],
      remembered: 'manual',
    });
    expect(orderSellerInputMethods(['manual'], 'text')).toEqual({
      methods: ['manual'],
      remembered: null,
    });
    expect(orderSellerInputMethods(['manual', 'batch'], 'batch')).toEqual({
      methods: ['batch', 'manual'],
      remembered: 'batch',
    });
    expect(orderSellerInputMethods(['manual', 'text'], 'batch')).toEqual({
      methods: ['manual', 'text'],
      remembered: null,
    });
  });

  it('reads and saves the last choice safely even when storage throws or holds garbage', () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    };

    expect(readLastSellerInputMethod(fakeStorage)).toBeNull();
    saveLastSellerInputMethod('text', fakeStorage);
    expect(store.get(SELLER_INPUT_METHOD_KEY)).toBe('text');
    expect(readLastSellerInputMethod(fakeStorage)).toBe('text');
    saveLastSellerInputMethod('batch', fakeStorage);
    expect(readLastSellerInputMethod(fakeStorage)).toBe('batch');
    saveLastSellerInputMethod('price-list', fakeStorage);
    expect(readLastSellerInputMethod(fakeStorage)).toBe('price-list');

    store.set(SELLER_INPUT_METHOD_KEY, 'video');
    expect(readLastSellerInputMethod(fakeStorage)).toBeNull();

    const brokenStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(readLastSellerInputMethod(brokenStorage)).toBeNull();
    expect(() => saveLastSellerInputMethod('manual', brokenStorage)).not.toThrow();
    expect(readLastSellerInputMethod(null)).toBeNull();
  });

  it('allows only relative /seller paths in safeSellerBack and blocks open redirects', () => {
    expect(safeSellerBack('/seller')).toBe('/seller');
    expect(safeSellerBack('/seller?actuality=1')).toBe('/seller?actuality=1');
    expect(safeSellerBack('/seller/points/abc-123/products')).toBe('/seller/points/abc-123/products');
    expect(safeSellerBack('/seller/text-input/review?submission=1')).toBe('/seller/text-input/review?submission=1');
    expect(safeCardConfirmBack('/seller?actuality=1')).toBe('/seller?actuality=1');
    expect(safeCardConfirmBack('/seller/points/abc-123/products')).toBe('/seller/points/abc-123/products');
    expect(safeCardConfirmBack('/seller/text-input/review?submission=1')).toBe('/seller');

    expect(safeSellerBack(null)).toBe('/seller');
    expect(safeSellerBack('')).toBe('/seller');
    expect(safeSellerBack('https://evil.test/seller')).toBe('/seller');
    expect(safeSellerBack('//evil.test/seller')).toBe('/seller');
    expect(safeSellerBack('/seller\\@evil.test')).toBe('/seller');
    expect(safeSellerBack('/seller-evil')).toBe('/seller');
    expect(safeSellerBack('/offers/123')).toBe('/seller');
    expect(safeSellerBack('javascript:alert(1)')).toBe('/seller');
    expect(safeSellerBack('/seller\nLocation: https://evil.test')).toBe('/seller');
  });

  it('validates reopen query patterns and preserves back in buildConfirmEditHref', () => {
    const id = '11111111-2222-3333-4444-555555555555';
    expect(isSafeSellerReopen('new=1')).toBe(true);
    expect(isSafeSellerReopen(`new=1&at=${id}`)).toBe(true);
    expect(isSafeSellerReopen(`edit=${id}`)).toBe(true);
    expect(isSafeSellerReopen(`draft=${id}`)).toBe(true);
    expect(isSafeSellerReopen(`point=${id}`)).toBe(true);

    expect(isSafeSellerReopen('new=1&evil=1')).toBe(false);
    expect(isSafeSellerReopen('https://evil.test')).toBe(false);
    expect(isSafeSellerReopen(null)).toBe(false);

    expect(buildConfirmEditHref({
      reopen: `edit=${id}`,
      changeSetId: 'cs-1',
      back: '/seller?actuality=1',
      fromTextReview: false,
      isCreate: false,
      isBatch: false,
      action: 'update_offer',
      targetOfferId: null,
    })).toBe(`/seller?edit=${id}&from=cs-1&back=%2Fseller%3Factuality%3D1`);

    expect(buildConfirmEditHref({
      reopen: `new=1&at=${id}`,
      changeSetId: 'cs-2',
      back: `/seller/points/${id}/products`,
      fromTextReview: false,
      isCreate: true,
      isBatch: false,
      action: 'create_offer',
      targetOfferId: null,
    })).toBe(`/seller?new=1&at=${id}&from=cs-2&back=%2Fseller%2Fpoints%2F${id}%2Fproducts`);

    expect(buildConfirmEditHref({
      reopen: 'new=1',
      changeSetId: 'cs-3',
      back: '//evil.test',
      fromTextReview: false,
      isCreate: true,
      isBatch: false,
      action: 'create_offer',
      targetOfferId: null,
    })).toBe('/seller?new=1&from=cs-3');
  });
});
