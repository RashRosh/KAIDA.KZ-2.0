import { jsx } from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ConfirmationBadge } from '../../src/app/(buyer)/_ui/SearchResultCard';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { loadDictionary } from '../../src/i18n/dictionaries';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import type { SearchOffer } from '../../src/modules/search/contracts/search.contract';

const offer: SearchOffer = {
  id: 'preview:0',
  product: { id: null, name: 'Томаты' },
  seller: { id: 'seller', displayName: 'Продавец' },
  location: { id: 'point', name: 'Точка', addressText: 'Алматы', openingHours: unsetOpeningHours() },
  price: { amount: '450', currency: 'KZT', unit: 'кг' },
  sellerComment: null,
  routeAvailable: false,
};

async function badge(initialLocale: 'ru' | 'kk', item: SearchOffer & { previewPendingConfirmation?: boolean }) {
  await loadDictionary('buyer', initialLocale);
  return renderToStaticMarkup(jsx(I18nProvider, {
    initialLocale, children: jsx(ConfirmationBadge, { offer: item }),
  }));
}

it.each([
  ['ru', 'Подтвердится после публикации'],
  ['kk', 'Жарияланғаннан кейін расталады'],
] as const)('shows pending publication without a freshness tier in %s', async (locale, label) => {
  const pending = { ...offer, previewPendingConfirmation: true };
  for (const item of [pending, { ...pending, actuality: { days: 0, ageing: false }, lastConfirmedAt: new Date().toISOString() }]) {
    const html = await badge(locale, item);
    expect(html).toContain(`>${label}</span>`);
    expect(html).not.toMatch(/data-tier|мин|Продавец подтвердил|Сатушы растады/);
  }
});

it('keeps the published point’s confirmation even when the editor uses a synthetic id', async () => {
  const html = await badge('ru', { ...offer, actuality: { days: 1, ageing: false } });
  expect(html).toContain('Продавец подтвердил: Вчера');
});
