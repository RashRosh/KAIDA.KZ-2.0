import { describe, expect, it } from 'vitest';
import {
  resolveBuyerOfferTitle,
  resolveCatalogProductName,
} from '../../src/modules/catalog/projection/localized-product-name';
import { projectBuyerOffer, type BuyerOfferFields } from '../../src/modules/search/projection/buyer-offer-projection';
import { WEEKDAYS, type OpeningHours } from '../../src/modules/locations/hours/opening-hours';

const allDay: OpeningHours = {
  timeZone: 'Asia/Almaty',
  days: Object.fromEntries(WEEKDAYS.map((day) => [day, { kind: '24h' as const }])) as OpeningHours['days'],
};

function sampleFields(overrides: Partial<BuyerOfferFields> = {}): BuyerOfferFields {
  return {
    id: '40000000-0000-4000-8000-000000000001',
    productId: '10000000-0000-4000-8000-000000000001',
    title: 'Баранина',
    catalogNames: { ru: 'Баранина', kk: 'Қой еті, жауырын' },
    packAmount: null,
    packUnit: null,
    seller: { id: '20000000-0000-4000-8000-000000000001', displayName: 'Асыл Ет' },
    location: { id: '30000000-0000-4000-8000-000000000001', name: 'Точка', addressText: 'Адрес', openingHours: allDay },
    locationPhoneE164: null,
    locationWhatsappPhoneE164: null,
    verifiedPhones: undefined,
    priceAmount: '5000.00',
    priceUnitCode: 'kg',
    priceUnitValue: null,
    wholesale: null,
    sellerComment: null,
    coverPhotoId: null,
    locationLatitude: 43.26,
    locationLongitude: 76.95,
    ...overrides,
  };
}

describe('B-CATNAME-LOCALE: resolveBuyerOfferTitle (Option A)', () => {
  const lamb = { ru: 'Баранина', kk: 'Қой еті, жауырын' };

  it('shows exact catalog name in the buyer locale for linked offers', () => {
    expect(resolveBuyerOfferTitle({ title: 'Баранина', productId: 'p1', catalogNames: lamb }, 'ru'))
      .toEqual({ name: 'Баранина' });
    expect(resolveBuyerOfferTitle({ title: 'Баранина', productId: 'p1', catalogNames: lamb }, 'kk'))
      .toEqual({ name: 'Қой еті, жауырын' });
    expect(resolveBuyerOfferTitle({ title: 'Қой еті, жауырын', productId: 'p1', catalogNames: lamb }, 'ru'))
      .toEqual({ name: 'Баранина' });
    expect(resolveBuyerOfferTitle({ title: 'Қой еті, жауырын', productId: 'p1', catalogNames: lamb }, 'kk'))
      .toEqual({ name: 'Қой еті, жауырын' });
  });

  it('preserves seller clarification in the seller language and switches to clean catalog name in the other locale', () => {
    expect(resolveBuyerOfferTitle({ title: 'Баранина, лопатка', productId: 'p1', catalogNames: lamb }, 'ru'))
      .toEqual({ name: 'Баранина, лопатка' });
    expect(resolveBuyerOfferTitle({ title: 'Баранина, лопатка', productId: 'p1', catalogNames: lamb }, 'kk'))
      .toEqual({ name: 'Қой еті, жауырын' });

    expect(resolveBuyerOfferTitle({ title: 'Қой еті, жауырын, жас', productId: 'p1', catalogNames: lamb }, 'kk'))
      .toEqual({ name: 'Қой еті, жауырын, жас' });
    expect(resolveBuyerOfferTitle({ title: 'Қой еті, жауырын, жас', productId: 'p1', catalogNames: lamb }, 'ru'))
      .toEqual({ name: 'Баранина' });
  });

  it('respects word boundaries and ё/е normalization when matching catalog prefix', () => {
    const honey = { ru: 'Мёд', kk: 'Бал' };
    expect(resolveBuyerOfferTitle({ title: 'Мед горный', productId: 'p2', catalogNames: honey }, 'ru'))
      .toEqual({ name: 'Мед горный' });
    expect(resolveBuyerOfferTitle({ title: 'Мед горный', productId: 'p2', catalogNames: honey }, 'kk'))
      .toEqual({ name: 'Бал' });

    const cheese = { ru: 'Сыр', kk: 'Ірімшік' };
    expect(resolveBuyerOfferTitle({ title: 'Сырок глазированный', productId: 'p3', catalogNames: cheese }, 'ru'))
      .toEqual({ name: 'Сыр' });
  });

  it('falls back to Russian catalog name with nameLocale=ru when Kazakh translation is missing', () => {
    const ruOnly = { ru: 'Баранина', kk: null };
    expect(resolveBuyerOfferTitle({ title: 'Баранина', productId: 'p1', catalogNames: ruOnly }, 'kk'))
      .toEqual({ name: 'Баранина', nameLocale: 'ru' });
    expect(resolveBuyerOfferTitle({ title: 'Баранина, лопатка', productId: 'p1', catalogNames: ruOnly }, 'kk'))
      .toEqual({ name: 'Баранина, лопатка', nameLocale: 'ru' });
  });

  it('keeps seller title verbatim for non-catalog offers (productId === null)', () => {
    expect(resolveBuyerOfferTitle({ title: 'Домашний соус особый', productId: null, catalogNames: null }, 'ru'))
      .toEqual({ name: 'Домашний соус особый' });
    expect(resolveBuyerOfferTitle({ title: 'Домашний соус особый', productId: null, catalogNames: null }, 'kk'))
      .toEqual({ name: 'Домашний соус особый' });
  });

  it('localizes standalone catalog product names with fallback nameLocale=ru', () => {
    expect(resolveCatalogProductName(lamb, 'ru')).toEqual({ name: 'Баранина' });
    expect(resolveCatalogProductName(lamb, 'kk')).toEqual({ name: 'Қой еті, жауырын' });
    expect(resolveCatalogProductName({ ru: 'Баранина', kk: null }, 'kk')).toEqual({ name: 'Баранина', nameLocale: 'ru' });
  });

  it('projects localized product name through projectBuyerOffer', () => {
    const kk = projectBuyerOffer(sampleFields({ title: 'Баранина, лопатка' }), 'kk');
    expect(kk.offer.product).toEqual({ id: '10000000-0000-4000-8000-000000000001', name: 'Қой еті, жауырын' });

    const ru = projectBuyerOffer(sampleFields({ title: 'Баранина, лопатка' }), 'ru');
    expect(ru.offer.product).toEqual({ id: '10000000-0000-4000-8000-000000000001', name: 'Баранина, лопатка' });

    const fallback = projectBuyerOffer(sampleFields({ catalogNames: { ru: 'Баранина', kk: null } }), 'kk');
    expect(fallback.offer.product).toEqual({
      id: '10000000-0000-4000-8000-000000000001',
      name: 'Баранина',
      nameLocale: 'ru',
    });
  });
});
