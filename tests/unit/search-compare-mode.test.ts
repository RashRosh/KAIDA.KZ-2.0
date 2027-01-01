import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsx } from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { loadDictionary } from '../../src/i18n/dictionaries';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import type { SearchOffer } from '../../src/modules/search/contracts/search.contract';
import { SearchCompareTable } from '../../src/app/(buyer)/_ui/SearchCompareTable';
import {
  parseSearchViewMode,
  readSearchViewMode,
  SEARCH_VIEW_MODE_STORAGE_KEY,
  writeSearchViewMode,
} from '../../src/app/(buyer)/_ui/search-view-mode';

function makeOffer(overrides: Partial<SearchOffer> = {}): SearchOffer {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    product: { id: '20000000-0000-4000-8000-000000000001', name: 'Баранина, мякоть', nameLocale: 'ru' },
    seller: { id: '30000000-0000-4000-8000-000000000001', displayName: 'ИП Серикбаев' },
    location: {
      id: '40000000-0000-4000-8000-000000000001',
      name: 'Павильон 12',
      addressText: 'ул. Жибек Жолы, 53',
      market: { marketName: 'Зелёный базар', summaryLine: null, landmarkLine: null },
      openingHours: unsetOpeningHours(),
    },
    price: { amount: '4200', currency: 'KZT', unit: 'кг' },
    wholesale: { amount: '3800', currency: 'KZT', batch: 'от 10 кг' },
    pack: '1 кг',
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

describe('Desktop Search view mode persistence (SSR-safe default grid)', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: {
        sessionStorage: makeMemoryStorage(),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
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

  it('defaults safely to grid when SSR (no window), unset, or given malformed storage values', () => {
    expect(parseSearchViewMode(null)).toBe('grid');
    expect(parseSearchViewMode(undefined)).toBe('grid');
    expect(parseSearchViewMode('')).toBe('grid');
    expect(parseSearchViewMode('table')).toBe('grid');
    expect(parseSearchViewMode('grid')).toBe('grid');
    expect(parseSearchViewMode('compare')).toBe('compare');

    expect(readSearchViewMode()).toBe('grid');

    delete (globalThis as { window?: unknown }).window;
    expect(readSearchViewMode()).toBe('grid');
  });

  it('round-trips compare and grid in sessionStorage under astap:search-view-mode', () => {
    writeSearchViewMode('compare');
    expect(window.sessionStorage.getItem(SEARCH_VIEW_MODE_STORAGE_KEY)).toBe('compare');
    expect(readSearchViewMode()).toBe('compare');

    writeSearchViewMode('grid');
    expect(window.sessionStorage.getItem(SEARCH_VIEW_MODE_STORAGE_KEY)).toBe('grid');
    expect(readSearchViewMode()).toBe('grid');
  });

  it('falls back cleanly in memory when sessionStorage throws', () => {
    Object.defineProperty(globalThis, 'window', {
      value: {
        sessionStorage: {
          getItem: () => { throw new Error('denied'); },
          setItem: () => { throw new Error('denied'); },
        },
      },
      configurable: true,
      writable: true,
    });

    writeSearchViewMode('compare');
    expect(readSearchViewMode()).toBe('compare');
    writeSearchViewMode('grid');
    expect(readSearchViewMode()).toBe('grid');
  });
});

describe('Desktop SearchCompareTable semantic rendering & RU/KK parity', () => {
  it('renders semantic table headers, shared offer fields, wholesale line, and omits Distance column when no offer has distance', async () => {
    const offer = makeOffer({ coverPhotoId: '50000000-0000-4000-8000-000000000001' });
    const html = await renderWithI18n('ru', jsx(SearchCompareTable, {
      offers: [offer],
      renderHeart: (item: SearchOffer, cls: string) => jsx('button', {
        type: 'button',
        className: cls,
        'data-testid': 'compare-favourite-heart',
        'aria-pressed': false,
        'aria-label': `Сохранить ${item.id}`,
      }),
    }));

    expect(html).toContain('data-testid="search-compare-table"');
    expect(html).toContain('data-has-distance="false"');
    expect(html).toContain('<table');
    expect(html).toContain('<th scope="col"');
    expect(html).toContain('Товар');
    expect(html).toContain('Цена и опт');
    expect(html).toContain('Точка и продавец');
    expect(html).toContain('Актуальность');
    expect(html).not.toContain('Расстояние');
    expect(html).toContain('Действия');

    expect(html).toContain(`href="/offers/${offer.id}"`);
    expect(html).toContain('Баранина, мякоть');
    expect(html).toContain('1 кг');
    expect(html).toContain('4\u00a0200\u00a0₸');
    expect(html).toContain('data-testid="wholesale-line"');
    expect(html).toContain('Павильон 12');
    expect(html).toContain('Зелёный базар');
    expect(html).toContain('ИП Серикбаев');
    expect(html).toContain('data-brand-mark="astap"');
    expect(html).toContain(`/media/photos/${offer.coverPhotoId}/thumb`);
    expect(html).toContain('data-testid="compare-favourite-heart"');
  });

  it('shows Distance column with formatted distance and clean em-dash fallback when mixed distance availability exists', async () => {
    const withDist = makeOffer({ id: '10000000-0000-4000-8000-000000000011', distanceMeters: 820 });
    const withoutDist = makeOffer({
      id: '10000000-0000-4000-8000-000000000012',
      price: null,
      wholesale: { amount: '145', currency: 'KZT', unit: 'кг', batch: 'от 25 кг' },
      distanceMeters: undefined,
    });
    const html = await renderWithI18n('ru', jsx(SearchCompareTable, {
      offers: [withDist, withoutDist],
      distanceBasis: 'straight',
      renderHeart: (_item: SearchOffer, cls: string) => jsx('button', { type: 'button', className: cls }),
    }));

    expect(html).toContain('data-has-distance="true"');
    expect(html).toContain('Расстояние');
    expect(html).toContain('820 м');
    expect(html).toContain('—');
    expect(html).toContain('data-wholesale-only="true"');
  });

  it('renders localized Kazakh headers cleanly without Russian leaks', async () => {
    const offer = makeOffer({ distanceMeters: 1500 });
    const html = await renderWithI18n('kk', jsx(SearchCompareTable, {
      offers: [offer],
      distanceBasis: 'straight',
      renderHeart: (_item: SearchOffer, cls: string) => jsx('button', { type: 'button', className: cls }),
    }));

    expect(html).toContain('aria-label="Салыстыру"');
    expect(html).toContain('Тауар');
    expect(html).toContain('Баға және көтерме');
    expect(html).toContain('Нүкте және сатушы');
    expect(html).toContain('Өзектілігі');
    expect(html).toContain('Қашықтық');
    expect(html).toContain('Әрекеттер');
    expect(html).not.toContain('Цена и опт');
    expect(html).not.toContain('Точка и продавец');
  });

  it('hides switcher and comparison table strictly below 1024px in CSS', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'app', '(buyer)', '_ui', 'search-results.module.css'),
      'utf8',
    );
    expect(css).toContain('@media (max-width: 1023px)');
    expect(css).toContain('.viewSwitcher');
    expect(css).toContain('.compareWrap');
    expect(css).toContain(".offerGrid[data-view-mode='compare']");
  });
});
