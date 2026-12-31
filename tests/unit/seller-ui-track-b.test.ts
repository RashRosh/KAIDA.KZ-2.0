import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  emptyWholesaleDraft,
  formatWholesaleCalculation,
} from '../../src/app/seller/_components/card-editor-state';
import { summarizePriceListEdits } from '../../src/app/seller/_components/SellerPriceList';
import { computeRowChange, type PriceListRow } from '../../src/app/seller/_components/price-list-model';
import { isBatchDirty } from '../../src/app/seller/_components/SellerBatchChangeSetCreate';
import type { BatchDraftRow } from '../../src/app/seller/_components/batch-table-model';
import { resolvePointProductsOrigin } from '../../src/app/seller/_components/SellerPointProducts';
import { ratingDisplaySpec } from '../../src/app/seller/_components/SellerComplaints';
import { RATING_RULES } from '../../src/modules/seller-rating/domain/seller-rating';
import { sellerRu } from '../../src/i18n/dictionaries/seller.ru';
import { sellerKk } from '../../src/i18n/dictionaries/seller.kk';

function sampleRow(id: string, price: string, locationId = 'loc-1'): PriceListRow {
  return {
    offerId: id,
    title: `Товар ${id}`,
    locationId,
    locationName: 'Точка 1',
    packLabel: null,
    initialActive: true,
    initialPriceAmount: price,
    priceUnit: { code: 'kg' },
    priceUnitLabel: 'кг',
    isWholesaleOnly: false,
    sellerComment: null,
  };
}

function addRow(overrides: Partial<BatchDraftRow> = {}): BatchDraftRow {
  return {
    key: 1,
    action: 'create_offer',
    offerId: '',
    productName: '',
    locationId: 'loc-1',
    priceAmount: '',
    priceUnit: { code: '', custom: '' },
    sellerComment: '',
    commentOpen: false,
    ...overrides,
  };
}

function manageRow(overrides: Partial<BatchDraftRow> = {}): BatchDraftRow {
  return {
    key: 10,
    action: 'update_offer',
    offerId: '',
    productName: '',
    locationId: '',
    priceAmount: '',
    priceUnit: { code: '', custom: '' },
    sellerComment: '',
    commentOpen: true,
    ...overrides,
  };
}

describe('Track B · PriceList dirty guard & hidden filter count (UI-19-01, §50)', () => {
  it('treats unchanged rows as clean, invalid or valid edits as dirty, and counts edits hidden by filter', () => {
    const r1 = sampleRow('1', '1500');
    const r2 = sampleRow('2', '2000');
    const r3 = sampleRow('3', '2500');

    const clean = summarizePriceListEdits(
      [r1, r2, r3].map((row) => ({
        row,
        change: computeRowChange(row, { active: true, price: row.initialPriceAmount! }),
      })),
      new Set(['1', '2', '3']),
    );
    expect(clean.dirty).toBe(false);
    expect(clean.validCount).toBe(0);
    expect(clean.hiddenEditedCount).toBe(0);

    // Invalid input «0» still marks form dirty so Back triggers leave guard.
    const invalidZero = summarizePriceListEdits(
      [
        { row: r1, change: computeRowChange(r1, { active: true, price: '0' }) },
        { row: r2, change: computeRowChange(r2, { active: true, price: '2000' }) },
      ],
      new Set(['1', '2']),
    );
    expect(invalidZero.dirty).toBe(true);
    expect(invalidZero.hasInvalid).toBe(true);
    expect(invalidZero.validCount).toBe(0);

    // 3 edited rows, 2 hidden by active search/point filter.
    const filtered = summarizePriceListEdits(
      [
        { row: r1, change: computeRowChange(r1, { active: true, price: '1600' }) },
        { row: r2, change: computeRowChange(r2, { active: true, price: '2100' }) },
        { row: r3, change: computeRowChange(r3, { active: false, price: '2500' }) },
      ],
      new Set(['1']),
    );
    expect(filtered.dirty).toBe(true);
    expect(filtered.totalDirtyCount).toBe(3);
    expect(filtered.validCount).toBe(3);
    expect(filtered.hiddenEditedCount).toBe(2);
    expect(filtered.hiddenValidCount).toBe(2);
  });
});

describe('Track B · Batch dirty guard across add and manage modes (UI-19-02)', () => {
  it('stays clean on pristine rows and turns dirty on any input in either mode', () => {
    expect(isBatchDirty([addRow(), addRow({ key: 2 })], [manageRow()], 'loc-1')).toBe(false);
    expect(isBatchDirty([addRow({ locationId: '' })], [manageRow()], '')).toBe(false);

    expect(isBatchDirty([addRow({ productName: 'Яблоки' })], [manageRow()], 'loc-1')).toBe(true);
    expect(isBatchDirty([addRow({ priceAmount: '1500' })], [manageRow()], 'loc-1')).toBe(true);
    expect(isBatchDirty([addRow({ locationId: 'loc-2' })], [manageRow()], 'loc-1')).toBe(true);
    expect(isBatchDirty([addRow({ locationId: 'loc-1' })], [manageRow()], '')).toBe(true);
    expect(isBatchDirty([addRow()], [manageRow({ offerId: 'offer-1' })], 'loc-1')).toBe(true);
    expect(isBatchDirty([addRow()], [manageRow({ action: 'deactivate_offer' })], 'loc-1')).toBe(true);
  });
});

describe('Track B · Wholesale live calculation summary (UI-17-01)', () => {
  it('formats live container × perContainer = total in RU and KK', () => {
    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '2', container: 'box', perContainer: '10' },
        'кг',
        'ru',
      ),
    ).toBe('2 ящика × 10 кг = 20 кг');

    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '1', container: 'box', perContainer: '5.5' },
        'кг',
        'ru',
      ),
    ).toBe('1 ящик × 5,5 кг = 5,5 кг');

    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '5', container: 'bag', perContainer: '25' },
        'кг',
        'ru',
      ),
    ).toBe('5 мешков × 25 кг = 125 кг');

    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '3', container: 'other', containerText: 'бидон', perContainer: '4' },
        'л',
        'ru',
      ),
    ).toBe('3 бидон × 4 л = 12 л');

    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '2', container: 'box', perContainer: '10' },
        'кг',
        'kk',
      ),
    ).toBe('2 жәшік × 10 кг = 20 кг');
  });

  it('returns null when unit container, missing unit, or invalid quantity is supplied', () => {
    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '10', container: 'unit', perContainer: '' },
        'кг',
        'ru',
      ),
    ).toBeNull();
    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '2', container: 'box', perContainer: '' },
        'кг',
        'ru',
      ),
    ).toBeNull();
    expect(
      formatWholesaleCalculation(
        { ...emptyWholesaleDraft(), batchCount: '2', container: 'box', perContainer: '10' },
        '',
        'ru',
      ),
    ).toBeNull();
  });
});

describe('Track B · Complaints rating threshold (UI-23-01)', () => {
  it('never renders 0 of 5 when count=0, shows real threshold progress for 1..4, and shows share from threshold', () => {
    expect(ratingDisplaySpec({ shown: false, sharePercent: null, count: 0, matchedCount: 0 })).toEqual({
      key: 'complaints.ratingNone',
    });

    expect(ratingDisplaySpec({ shown: false, sharePercent: null, count: 1, matchedCount: 1 })).toEqual({
      key: 'complaints.ratingProgress.one',
      params: { count: 1, min: RATING_RULES.minCountToShow },
    });

    expect(ratingDisplaySpec({ shown: false, sharePercent: null, count: 3, matchedCount: 3 })).toEqual({
      key: 'complaints.ratingProgress.few',
      params: { count: 3, min: RATING_RULES.minCountToShow },
    });

    expect(ratingDisplaySpec({ shown: true, sharePercent: 92, count: 5, matchedCount: 5 })).toEqual({
      key: 'complaints.ratingShare',
      params: { share: 92, count: 5 },
    });
  });
});

describe('Track B · Point products origin return (UI-22-02)', () => {
  it('returns to showcase or points based on ?from= and safely falls back to /seller/points', () => {
    expect(resolvePointProductsOrigin('showcase')).toEqual({
      backHref: '/seller',
      backLabelKey: 'pointProducts.backShowcase',
      navActive: 'showcase',
      fromQuery: '?from=showcase',
    });
    expect(resolvePointProductsOrigin('points')).toEqual({
      backHref: '/seller/points',
      backLabelKey: 'pointProducts.back',
      navActive: 'points',
      fromQuery: '?from=points',
    });
    expect(resolvePointProductsOrigin(null).backHref).toBe('/seller/points');
    expect(resolvePointProductsOrigin('https://evil.test').backHref).toBe('/seller/points');
  });
});

describe('Track B · RU/KK parity & zero hardcoded Russian leaks in CardEditor (UI-37-01)', () => {
  it('keeps full RU/KK parity for all Track B dictionary keys', () => {
    expect(Object.keys(sellerKk).sort()).toEqual(Object.keys(sellerRu).sort());
    const spotKeys = [
      'card.leaveWithoutSaving',
      'showcase.addCta',
      'showcase.pricesCta',
      'pointDetails.copyFromPhone',
      'pointDetails.consequencePhone',
      'pointDetails.consequenceWhatsapp',
      'pointDetails.telegramConnectShort',
      'pointDetails.telegramShowPoint',
      'pointDetails.telegramWhyBot',
      'complaints.ratingNone',
      'complaints.ratingProgress.few',
      'archive.emptyExplain',
    ] as const;
    for (const key of spotKeys) {
      expect(sellerRu[key].trim().length, `${key} ru`).toBeGreaterThan(0);
      expect(sellerKk[key].trim().length, `${key} kk`).toBeGreaterThan(0);
    }
  });

  it('has no hardcoded Russian UI strings in CardEditor.tsx', () => {
    const source = readFileSync(
      join(__dirname, '../../src/app/seller/_components/CardEditor.tsx'),
      'utf8',
    );
    const forbiddenLiterals = [
      '· необязательно',
      'Выбрана автоматически',
      'Назад к карточке',
      'Цены по точкам',
      'Название для покупателей',
      'Где находится точка',
      'Выбрать торговые точки',
      'Не закрывайте приложение пару секунд',
    ];
    for (const literal of forbiddenLiterals) {
      expect(source, `Hardcoded Russian literal found: ${literal}`).not.toContain(literal);
    }
  });
});
