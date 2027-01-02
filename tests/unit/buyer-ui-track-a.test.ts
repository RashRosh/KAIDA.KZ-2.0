import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsx } from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { loadDictionary, translate } from '../../src/i18n/dictionaries';
import { buyerKk } from '../../src/i18n/dictionaries/buyer.kk';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import type { BuyerKey } from '../../src/i18n/keys';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import type { SearchOffer } from '../../src/modules/search/contracts/search.contract';
import { searchExamplesResponseSchema, searchResponseSchema } from '../../src/modules/search/contracts/search.contract';
import {
  clearLastSearchState,
  LAST_SEARCH_STORAGE_KEY,
  readLastSearchState,
  writeLastSearchState,
} from '../../src/modules/search/last-search-state';
import { buildVocabulary, proposeCorrection, proposeSuggestion } from '../../src/modules/search/typo/typo-rules';
import { WelcomeDemoCard } from '../../src/app/(buyer)/_ui/FirstEntryScreen';
import { isStaleSearchResponse } from '../../src/app/(buyer)/_ui/SearchScreen';
import { hasMixedPriceUnits, SortControl } from '../../src/app/(buyer)/_ui/SortPopover';
import { ConfirmationBadge, resolveConfirmationDisplay, SearchResultCard } from '../../src/app/(buyer)/_ui/SearchResultCard';
import { OfferDetails } from '../../src/app/(buyer)/_ui/offer-details';
import { TrackConfirmDialog } from '../../src/app/(buyer)/_ui/use-interest';
import {
  clearNearbySessionCache,
  NEARBY_SESSION_CACHE_KEY,
  NEARBY_SESSION_TTL_MS,
  readNearbySessionCache,
  updateNearbySessionScroll,
  writeNearbySessionCache,
} from '../../src/app/(buyer)/nearby/NearbyFeed';

function makeOffer(overrides: Partial<SearchOffer> = {}): SearchOffer {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    product: { id: '20000000-0000-4000-8000-000000000001', name: 'Корюшка', nameLocale: 'ru' },
    seller: { id: '30000000-0000-4000-8000-000000000001', displayName: 'Рыбный двор' },
    location: {
      id: '40000000-0000-4000-8000-000000000001',
      name: 'Павильон 7',
      addressText: 'Алматы, Жибек Жолы 53',
      openingHours: unsetOpeningHours(),
    },
    price: { amount: '2400', currency: 'KZT', unit: 'кг' },
    sellerComment: null,
    routeAvailable: true,
    actuality: { days: 0, ageing: false },
    lastConfirmedAt: '2026-12-30T10:00:00.000Z',
    ...overrides,
  };
}

async function renderWithI18n(locale: 'ru' | 'kk', node: React.ReactElement) {
  await loadDictionary('buyer', locale);
  return renderToStaticMarkup(jsx(I18nProvider, { initialLocale: locale, children: node }));
}

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => { store.delete(key); },
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
}

describe('UI-24-01: Welcome demo card honesty', () => {
  it.each([
    ['ru', 'Пример предложения'],
    ['kk', 'Ұсыныс үлгісі'],
  ] as const)('labels the demo card cleanly in %s without fake 15 мин freshness or deceptive contact icons', async (locale, expectedBadge) => {
    const html = await renderWithI18n(locale, jsx(WelcomeDemoCard, { hidden: false }));
    expect(html).toContain(expectedBadge);
    expect(html).not.toContain('15 мин');
    // Phone and WhatsApp paths must not be rendered inside the demo card.
    expect(html).not.toContain('M5 4h4l2 5');
    expect(html).not.toContain('M3 21l1.65-3.8');
  });
});

describe('UI-25 & UI-26: Live examples schema, clear/abort guard, and typo suggestion', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const storage = makeMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: storage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
    }
  });

  it('validates live search examples without fabricated stock or counts', () => {
    const parsed = searchExamplesResponseSchema.parse({
      examples: [
        { label: 'Корюшка', query: 'Корюшка', productId: '20000000-0000-4000-8000-000000000001', nameLocale: 'ru' },
        { label: 'Тау балы', query: 'Тау балы', nameLocale: 'kk' },
      ],
    });
    expect(parsed.examples).toHaveLength(2);
    expect(searchExamplesResponseSchema.parse({ examples: [] }).examples).toEqual([]);
  });

  it('clears persisted last search state and flags aborted/superseded responses as stale', () => {
    writeLastSearchState({ query: 'Корюшка', sort: 'price', direction: 'asc' });
    expect(readLastSearchState()?.query).toBe('Корюшка');
    clearLastSearchState();
    expect(readLastSearchState()).toBeNull();
    expect(window.sessionStorage.getItem(LAST_SEARCH_STORAGE_KEY)).toBeNull();

    // Stale response after clear (seq incremented or signal aborted) must never repopulate view.
    expect(isStaleSearchResponse(true, 1, 1)).toBe(true);
    expect(isStaleSearchResponse(false, 1, 2)).toBe(true);
    expect(isStaleSearchResponse(false, 2, 2)).toBe(false);
  });

  it('proposes «корюшка» for «корюшкк» via explicit non-silent suggestion without weakening strict auto-correction', () => {
    const vocab = buildVocabulary(['корюшка', 'малина', 'баранина'], 100);
    // Strict auto-correction remains conservative.
    expect(proposeCorrection('корюшкк', vocab)).toBeNull();
    expect(proposeCorrection('машина', vocab)).toBeNull();
    // Explicit clickable suggestion recovers «корюшкк» → «корюшка».
    expect(proposeSuggestion('корюшкк', vocab)).toEqual({ from: 'корюшкк', to: 'корюшка' });
    // SearchResponse accepts optional non-silent suggestion field.
    const res = searchResponseSchema.parse({
      query: 'Корюшкк',
      resolvedProduct: null,
      offers: [],
      suggestion: { query: 'Корюшка' },
    });
    expect(res.suggestion?.query).toBe('Корюшка');
  });
});

describe('UI-28: Honest sort popover and mixed-units labeling', () => {
  it('detects mixed units across retail and wholesale offers', () => {
    const kg1 = makeOffer({ id: '10000000-0000-4000-8000-000000000001', price: { amount: '2400', currency: 'KZT', unit: 'кг' } });
    const kg2 = makeOffer({ id: '10000000-0000-4000-8000-000000000002', price: { amount: '2600', currency: 'KZT', unit: 'кг' } });
    const pcs = makeOffer({ id: '10000000-0000-4000-8000-000000000003', price: { amount: '800', currency: 'KZT', unit: 'шт.' } });
    const pack = makeOffer({ id: '10000000-0000-4000-8000-000000000004', price: { amount: '1200', currency: 'KZT', unit: 'упак.' }, pack: '500 г' });

    expect(hasMixedPriceUnits([kg1, kg2])).toBe(false);
    expect(hasMixedPriceUnits([kg1, pcs])).toBe(true);
    expect(hasMixedPriceUnits([kg1, pack])).toBe(true);
  });

  it('uses two-arrow icon, explicit direction words, mixed-units «По сумме» / «Сомасы бойынша», and opaque menu surface', async () => {
    const htmlRu = await renderWithI18n('ru', jsx(SortControl, {
      sort: 'relevance',
      direction: 'desc',
      busy: false,
      disabled: false,
      onChoose: () => {},
      onReset: () => {},
    }));
    expect(htmlRu).toContain('По совпадению');
    // Unified Track C SearchIcon name="sort" path present, old funnel path absent.
    expect(htmlRu).toContain('M8 5v14M4 9l4-4 4 4');
    expect(htmlRu).not.toContain('M4 5h16l-6 8v5l-4 2v-7z');

    const htmlMixedRu = await renderWithI18n('ru', jsx(SortControl, {
      sort: 'price',
      direction: 'asc',
      mixedUnits: true,
      busy: false,
      disabled: false,
      onChoose: () => {},
      onReset: () => {},
    }));
    expect(htmlMixedRu).toContain('По сумме');
    expect(htmlMixedRu).not.toContain('Самый выгодный');

    const htmlMixedKk = await renderWithI18n('kk', jsx(SortControl, {
      sort: 'price',
      direction: 'asc',
      mixedUnits: true,
      busy: false,
      disabled: false,
      onChoose: () => {},
      onReset: () => {},
    }));
    expect(htmlMixedKk).toContain('Сомасы бойынша');

    const css = readFileSync(join(__dirname, '../../src/app/(buyer)/_ui/sort-popover.module.css'), 'utf8');
    expect(css).not.toContain('--glass-sheet-bg');
    expect(css).not.toContain('backdrop-filter');
  });
});

describe('UI-29-01: Nearby ephemeral session cache (no persistent coordinates)', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const storage = makeMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: storage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
    }
  });

  it('restores nearby offers and scroll position within TTL without storing raw coordinates', () => {
    const now = 1_700_000_000_000;
    const response = { offers: [{ ...makeOffer(), distanceMeters: 22 }], distanceBasis: 'straight' as const };
    writeNearbySessionCache('ru', response, 240, now);

    const raw = window.sessionStorage.getItem(NEARBY_SESSION_CACHE_KEY) ?? '';
    expect(raw).not.toContain('latitude');
    expect(raw).not.toContain('longitude');
    expect(raw).not.toContain('buyerLocation');

    const restored = readNearbySessionCache('ru', now + 60_000);
    expect(restored?.result.offers).toHaveLength(1);
    expect(restored?.scrollTop).toBe(240);

    // Locale mismatch does not leak Russian items into KK view.
    expect(readNearbySessionCache('kk', now + 60_000)).toBeNull();

    // Update scroll position preserves saved offers.
    updateNearbySessionScroll('ru', 480, now + 90_000);
    expect(readNearbySessionCache('ru', now + 120_000)?.scrollTop).toBe(480);

    // Expired cache (> 10 min) is discarded automatically.
    expect(readNearbySessionCache('ru', now + NEARBY_SESSION_TTL_MS + 1)).toBeNull();

    // Explicit clear removes cache.
    writeNearbySessionCache('ru', response, 0, now);
    clearNearbySessionCache();
    expect(readNearbySessionCache('ru', now + 1000)).toBeNull();
  });
});

describe('UI-18-03 & UI-30: Clock freshness, no-photo parity, contacts fallback, and single-point seller', () => {
  it('formats explicit confirmation text with clock icon, handles unknown date safely, and never fabricates В наличии', async () => {
    const tRu = (key: BuyerKey, params?: Record<string, string | number>) =>
      translate((k) => buyerRu[k as BuyerKey], key, params);
    const tKk = (key: BuyerKey, params?: Record<string, string | number>) =>
      translate((k) => buyerKk[k as BuyerKey], key, params);

    const baseMs = Date.parse('2026-12-30T10:00:00.000Z');
    const twoHoursMs = baseMs + 2 * 60 * 60 * 1000;
    const standard = resolveConfirmationDisplay(makeOffer(), twoHoursMs, 'ru', tRu, false);
    expect(standard?.text).toBe('Подтверждено продавцом 2 ч назад');
    expect(standard?.text).not.toContain('В наличии');

    const detail = resolveConfirmationDisplay(makeOffer(), twoHoursMs, 'ru', tRu, true);
    expect(detail?.text).toBe('Продавец подтвердил цену и наличие 2 ч назад');

    // Compact photo-corner pill (SearchResultCard): short factual age in RU & KK + full ariaLabel.
    expect(resolveConfirmationDisplay(makeOffer(), baseMs + 60_000, 'ru', tRu, false, true)).toMatchObject({
      text: '1 мин',
      ariaLabel: 'Продавец подтвердил: 1 мин назад',
      tier: 1,
    });
    expect(resolveConfirmationDisplay(makeOffer(), baseMs + 3 * 60_000, 'ru', tRu, false, true)).toMatchObject({
      text: '3 мин',
      ariaLabel: 'Продавец подтвердил: 3 мин назад',
      tier: 1,
    });
    expect(resolveConfirmationDisplay(makeOffer(), twoHoursMs, 'ru', tRu, false, true)).toMatchObject({
      text: '2 ч',
      ariaLabel: 'Продавец подтвердил: 2 ч назад',
      tier: 1,
    });
    expect(resolveConfirmationDisplay(makeOffer(), twoHoursMs, 'kk', tKk, false, true)).toMatchObject({
      text: '2 сағ',
      ariaLabel: 'Сатушы растады: 2 сағ бұрын',
      tier: 1,
    });
    expect(resolveConfirmationDisplay(makeOffer(), baseMs + 3 * 24 * 60 * 60 * 1000, 'ru', tRu, false, true)).toMatchObject({
      text: '3 дня',
      ariaLabel: 'Продавец подтвердил: 3 дня назад',
      tier: 4,
    });
    expect(resolveConfirmationDisplay(makeOffer(), baseMs + 3 * 24 * 60 * 60 * 1000, 'kk', tKk, false, true)).toMatchObject({
      text: '3 күн',
      ariaLabel: 'Сатушы растады: 3 күн бұрын',
      tier: 4,
    });
    // Fallback without valid timestamp uses honest actuality day text without fabricating 0 ч.
    expect(resolveConfirmationDisplay({ actuality: { days: 0, ageing: false }, lastConfirmedAt: undefined }, twoHoursMs, 'ru', tRu, false, true)).toMatchObject({
      text: 'Сегодня',
      ariaLabel: 'Продавец подтвердил: Сегодня',
      tier: 2,
    });
    expect(resolveConfirmationDisplay({ actuality: { days: 0, ageing: false }, lastConfirmedAt: undefined }, twoHoursMs, 'kk', tKk, false, true)).toMatchObject({
      text: 'Бүгін',
      ariaLabel: 'Сатушы растады: Бүгін',
      tier: 2,
    });

    // Unknown date must return null in both standard and compact modes, never «0 ч».
    expect(resolveConfirmationDisplay({ actuality: undefined, lastConfirmedAt: undefined }, twoHoursMs, 'ru', tRu, false)).toBeNull();
    expect(resolveConfirmationDisplay({ actuality: undefined, lastConfirmedAt: undefined }, twoHoursMs, 'ru', tRu, false, true)).toBeNull();

    // Clock icon is rendered, leaf icon is absent; compact badge includes title + aria-label inside .photo on SearchResultCard.
    const badgeHtml = await renderWithI18n('ru', jsx(ConfirmationBadge, { offer: makeOffer(), compact: true }));
    expect(badgeHtml).toContain('M12 7v5l3 2');
    expect(badgeHtml).not.toContain('M12 3c4 2.5 6 5.5 6 9');
    expect(badgeHtml).toContain('aria-label="Продавец подтвердил: Сегодня"');
    expect(badgeHtml).toContain('title="Продавец подтвердил: Сегодня"');
    expect(badgeHtml).toContain('>Сегодня</span>');
    expect(badgeHtml).not.toContain('Подтверждено');

    const cardHtml = await renderWithI18n('ru', jsx(SearchResultCard, {
      offer: makeOffer(),
      heart: jsx('button', { type: 'button', 'data-testid': 'favourite-heart' }),
    }));
    const photoIdx = cardHtml.indexOf('i-logo');
    const titleIdx = cardHtml.indexOf('id="offer-');
    const badgeIdx = cardHtml.indexOf('aria-label="Продавец подтвердил:');
    expect(photoIdx).toBeGreaterThan(-1);
    expect(titleIdx).toBeGreaterThan(photoIdx);
    expect(badgeIdx).toBeGreaterThan(titleIdx);
    expect(cardHtml).toContain('Подтверждено продавцом');
  });

  it('uses compact no-photo bar, shows honest no-contacts notice, and suppresses 1-point seller link loop', async () => {
    const singlePointOffer = {
      ...makeOffer({ location: { ...makeOffer().location, contacts: undefined } }),
      photos: [],
      lastConfirmedAt: '2026-12-30T10:00:00.000Z',
      sellerPublicPointsCount: 1,
    };

    const htmlSingle = await renderWithI18n('ru', jsx(OfferDetails, { offer: singlePointOffer }));
    expect(htmlSingle).toContain('data-testid="offer-no-photo"');
    expect(htmlSingle).toContain('noPhotoBar');
    expect(htmlSingle).toContain('data-testid="offer-no-contacts"');
    expect(htmlSingle).toContain('Контакты не указаны');
    expect(htmlSingle).toContain('Режим работы не указан');
    expect(htmlSingle).not.toContain('Закрыто');
    // Single public point: seller rendered as plain <p>, NOT an anchor link to /sellers/[id].
    expect(htmlSingle).not.toContain(`/sellers/${singlePointOffer.seller.id}`);
    expect(htmlSingle).toContain('data-testid="offer-seller">Рыбный двор</p>');

    // Multiple public points: seller keeps the link to /sellers/[id].
    const htmlMulti = await renderWithI18n('ru', jsx(OfferDetails, {
      offer: { ...singlePointOffer, sellerPublicPointsCount: 2 },
    }));
    expect(htmlMulti).toContain(`href="/sellers/${singlePointOffer.seller.id}"`);
  });
});

describe('UI-31-03: Interest confirmation dialog CTA and aria-describedby', () => {
  it.each([
    ['ru', 'Добавить в подборку', 'Уведомления пока не отправляются.'],
    ['kk', 'Топтамаға қосу', 'Хабарламалар әзірге жіберілмейді.'],
  ] as const)('wires honest notice into aria-describedby and uses collection CTA in %s', async (locale, expectedCta, expectedNotice) => {
    const html = await renderWithI18n(locale, jsx(TrackConfirmDialog, {
      open: true,
      productName: 'Корюшка',
      pending: false,
      onConfirm: () => {},
      onClose: () => {},
      portal: false,
    }));

    expect(html).toContain(`data-testid="track-confirm-accept">${expectedCta}</button>`);
    expect(html).toContain(expectedNotice);

    const describedByMatch = html.match(/aria-describedby="([^"]+)"/);
    expect(describedByMatch).not.toBeNull();
    const ids = describedByMatch![1]!.split(/\s+/);
    expect(ids).toHaveLength(2);
    // Both the main description and the honest notification disclaimer are referenced by aria-describedby.
    expect(html).toContain(`id="${ids[0]}"`);
    expect(html).toContain(`id="${ids[1]}"`);
    expect(html).toMatch(new RegExp(`id="${ids[1]}"[^>]*>${expectedNotice.replace('.', '\\.')}</p>`));
  });

  it('maintains 100% RU/KK key parity for all buyer dictionary keys', () => {
    expect(Object.keys(buyerKk).sort()).toEqual(Object.keys(buyerRu).sort());
  });
});
