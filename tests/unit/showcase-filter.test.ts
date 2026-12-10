import { describe, expect, it } from 'vitest';
import type { OfferDraftView } from '../../src/modules/offers/drafts/offer-draft.contract';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import { groupCards, showcaseEntries } from '../../src/app/seller/_components/card-model';
import {
  countShowcaseByPoint,
  filterShowcaseEntries,
  normalizeShowcaseQuery,
  shouldShowShowcaseSearch,
  SHOWCASE_SEARCH_THRESHOLD,
} from '../../src/app/seller/_components/showcase-filter';

const locA = { id: 'loc-a', name: 'Зелёный базар', addressText: 'ул. Жибек Жолы, 53' };
const locB = { id: 'loc-b', name: 'Павильон 12', addressText: 'ул. Рыскулова, 58' };

function makeOffer(over: Partial<SellerOfferView> & { id: string; cardId: string; name: string; loc: typeof locA }): SellerOfferView {
  const { id, cardId, name, loc, packLabel, sellerComment, updatedAt, ...rest } = over;
  return {
    product: { id: null, name },
    location: loc,
    status: 'active',
    buyerVisible: true,
    price: { amount: '1500', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
    priceOwn: false,
    wholesale: null,
    pack: null,
    packLabel: packLabel ?? null,
    sellerComment: sellerComment ?? null,
    photos: [],
    actuality: { days: 0, stage: 'fresh', due: false },
    removal: null,
    revision: 1,
    lastConfirmedAt: '2026-12-10T10:00:00Z',
    updatedAt: updatedAt ?? '2026-12-10T10:00:00Z',
    ...rest,
    id,
    cardId,
  } as SellerOfferView;
}

function makeDraft(over: { id: string; title: string; points?: string[]; comment?: string; pack?: { amount: string; unit: 'g' | 'kg' | 'ml' | 'l' } | null }): OfferDraftView {
  return {
    id: over.id,
    createdAt: '2026-12-10T10:00:00Z',
    updatedAt: '2026-12-10T11:00:00Z',
    payload: {
      title: over.title,
      productId: null,
      price: '1200',
      unit: { code: 'kg' },
      pack: over.pack ?? null,
      sellerComment: over.comment ?? '',
      photoIds: [],
      points: (over.points ?? []).map((locationId) => ({ locationId, ownPrice: null })),
    },
  };
}

describe('S-SHOWCASE-NAV filter helper', () => {
  it('enforces the PO-approved 6-item threshold for showing search (Q1A)', () => {
    expect(SHOWCASE_SEARCH_THRESHOLD).toBe(6);
    expect(shouldShowShowcaseSearch(0, 0)).toBe(false);
    expect(shouldShowShowcaseSearch(5, 0)).toBe(false);
    expect(shouldShowShowcaseSearch(4, 1)).toBe(false);
    expect(shouldShowShowcaseSearch(6, 0)).toBe(true);
    expect(shouldShowShowcaseSearch(4, 2)).toBe(true);
  });

  it('normalizes case, whitespace, and ё/е', () => {
    expect(normalizeShowcaseQuery('  МЁД   горный  ')).toBe('мед горный');
    expect(normalizeShowcaseQuery('Зелёный Базар')).toBe('зеленый базар');
  });

  it('counts cards and drafts per trading point (Q2A)', () => {
    const cards = groupCards([
      makeOffer({ id: 'o1', cardId: 'c1', name: 'Мёд липовый', loc: locA }),
      makeOffer({ id: 'o2', cardId: 'c1', name: 'Мёд липовый', loc: locB }),
      makeOffer({ id: 'o3', cardId: 'c2', name: 'Курага', loc: locA }),
    ]);
    const drafts = [
      makeDraft({ id: 'd1', title: 'Изюм', points: [locB.id] }),
      makeDraft({ id: 'd2', title: 'Чернослив без точки', points: [] }),
    ];
    const entries = showcaseEntries(cards, drafts);
    expect(countShowcaseByPoint(entries, [locA, locB])).toEqual({
      total: 4,
      byLocation: { [locA.id]: 2, [locB.id]: 2 },
    });
  });

  it('filters by query (name, pack, comment, location) and combines with point chip', () => {
    const cards = groupCards([
      makeOffer({ id: 'o1', cardId: 'c1', name: 'Мёд горный', packLabel: '500 г', sellerComment: 'Свежий сбор', loc: locA }),
      makeOffer({ id: 'o2', cardId: 'c2', name: 'Баранина', sellerComment: 'Фермерская лопатка', loc: locB }),
    ]);
    const drafts = [
      makeDraft({ id: 'd1', title: 'Сыр твёрдый', points: [locA.id], pack: { amount: '300', unit: 'g' } }),
      makeDraft({ id: 'd2', title: 'Молоко домашнее', points: [] }),
    ];
    const entries = showcaseEntries(cards, drafts);
    const locNames = new Map([
      [locA.id, locA.name],
      [locB.id, locB.name],
    ]);

    // ё/е + case insensitive on name
    expect(filterShowcaseEntries(entries, { query: 'мед', locationId: null, locationNames: locNames }).map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id))
      .toEqual(['c1']);
    // match by packLabel
    expect(filterShowcaseEntries(entries, { query: '500 г', locationId: null, locationNames: locNames }).map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id))
      .toEqual(['c1']);
    // match by comment
    expect(filterShowcaseEntries(entries, { query: 'лопатка', locationId: null, locationNames: locNames }).map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id))
      .toEqual(['c2']);
    // match by point name (includes card + draft linked to locA)
    expect(filterShowcaseEntries(entries, { query: 'зеленый базар', locationId: null, locationNames: locNames }).map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id).sort())
      .toEqual(['c1', 'd1']);
    // point filter excludes unassigned drafts and other-point cards
    expect(filterShowcaseEntries(entries, { query: '', locationId: locA.id, locationNames: locNames }).map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id).sort())
      .toEqual(['c1', 'd1']);
    // combined point + query
    expect(filterShowcaseEntries(entries, { query: 'баранина', locationId: locA.id, locationNames: locNames })).toEqual([]);
    expect(filterShowcaseEntries(entries, { query: 'твердый', locationId: locA.id, locationNames: locNames }).map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id))
      .toEqual(['d1']);
  });
});
