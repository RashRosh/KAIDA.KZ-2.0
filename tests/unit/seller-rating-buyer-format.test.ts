import { describe, expect, it } from 'vitest';
import { formatBuyerSellerRating as formatWith } from '../../src/app/(buyer)/_ui/BuyerSellerRating';
import type { Locale } from '../../src/i18n/config';
import { translate } from '../../src/i18n/dictionaries';
import { buyerKk } from '../../src/i18n/dictionaries/buyer.kk';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import type { BuyerKey } from '../../src/i18n/keys';

// O-PERF-I18N: the formatter reads the page's buyer translator; here it is the buyer dictionary of each language.
const formatBuyerSellerRating = (locale: Locale, rating?: Parameters<typeof formatWith>[1]) => {
  const dictionary = locale === 'ru' ? buyerRu : buyerKk;
  return formatWith((key, values) => translate((name: BuyerKey) => dictionary[name], key, values), rating);
};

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
