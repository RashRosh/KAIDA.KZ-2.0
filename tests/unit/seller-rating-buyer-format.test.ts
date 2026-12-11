import { describe, expect, it } from 'vitest';
import { formatBuyerSellerRating } from '../../src/app/(buyer)/_ui/BuyerSellerRating';

describe('buyer seller rating copy', () => {
  it.each([
    [1, 'оценка'], [2, 'оценки'], [4, 'оценки'], [5, 'оценок'],
    [11, 'оценок'], [12, 'оценок'], [14, 'оценок'], [21, 'оценка'],
    [22, 'оценки'], [25, 'оценок'], [101, 'оценка'], [111, 'оценок'],
  ])('inflects %i as «%s» in Russian', (count, word) => {
    expect(formatBuyerSellerRating('ru', { shown: true, sharePercent: 80, count })).toEqual({
      beforeShare: 'Всё совпало у ',
      share: '80%',
      afterShare: ` покупателей · ${count} ${word}`,
    });
  });

  it('uses the seller role when rating is off and hides the count under the threshold', () => {
    expect(formatBuyerSellerRating('ru')).toBe('Продавец');
    expect(formatBuyerSellerRating('ru', { shown: false, sharePercent: null, count: 4 }))
      .toBe('Продавец · Оценок пока мало');
  });

  it('localizes both rating states in Kazakh', () => {
    expect(formatBuyerSellerRating('kk')).toBe('Сатушы');
    expect(formatBuyerSellerRating('kk', { shown: false, sharePercent: null, count: 4 }))
      .toBe('Сатушы · Бағалар әзірге аз');
    expect(formatBuyerSellerRating('kk', { shown: true, sharePercent: 0, count: 5 })).toEqual({
      beforeShare: 'Сатып алушылардың ',
      share: '0%',
      afterShare: '-ында бәрі сәйкес келді · 5 баға',
    });
  });
});
