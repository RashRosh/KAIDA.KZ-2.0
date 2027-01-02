'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { offerCount } from '../../../i18n/format';
import { buyerLocationSchema, type BuyerLocation } from '../../../modules/search/contracts/buyer-location.contract';
import {
  NATURAL_SORT_DIRECTION,
  orderRequestFields,
  searchExamplesResponseSchema,
  searchProductIdSchema,
  searchQuerySchema,
  searchResponseSchema,
  type SearchExample,
  type SearchIntent,
  type SearchOffer,
  type SearchResponse,
  type SearchSortDirection,
  type SearchSortMode,
} from '../../../modules/search/contracts/search.contract';
import {
  clearLastSearchState,
  normalizeGeoDependentState,
  readLastSearchState,
  writeLastSearchState,
} from '../../../modules/search/last-search-state';
import { Ic } from '../../seller/_kaida/ui';
import { KaidaIcon } from '../../_components/KaidaIcon';
import { watchSessionChanges } from '../../_components/session-change';
import {
  getTestModeGeneration,
  isTestModeAuthorized,
  subscribeTestModeInvalidation,
  type TestModeInvalidationReason,
} from '../../_components/test-mode-guard';
import { interestsResponseSchema } from '../../../modules/interests/contracts/interests.contract';
import { BuyerScreen, markNearbyIntent } from './buyer-ui';
import { ProductSuggestionList, useProductSuggestions, type SuggestedProduct } from './product-suggestions';
import { hasMixedPriceUnits, SortControl } from './SortPopover';
import { IntentSuppression, consumeFirstEntryHandoff, intentKey } from './search-intent';
import design from './search-results.module.css';
import home from './search-home.module.css';
import offerStyles from './offer.module.css';
import shareStyles from './share-button.module.css';
import { isConfirmedWithin24h, SearchResultCard, SearchResultSkeletons } from './SearchResultCard';
import { SearchCompareTable } from './SearchCompareTable';
import { useSearchViewMode } from './search-view-mode';
import { clearOfferDistance } from './offer-distance';
import { KaidaWordmark, SearchIcon } from './SearchIcon';
import { buildCanonicalShareUrl, buildOfferShareTitle, sharePublicLink } from './share-link';
import { useFavourites } from './use-favourites';

type SearchState =
  | { kind: 'initial' | 'loading' | 'validation' | 'error' }
  | { kind: 'success'; result: SearchResponse };

type BuyerLocationState =
  | { kind: 'not_enabled' | 'requesting' | 'error' }
  | { kind: 'enabled'; point: BuyerLocation };

type LastSearchParams = {
  query: string;
  productId?: string;
  location?: BuyerLocation;
  sort: SearchSortMode;
  direction: SearchSortDirection;
  typed?: boolean;
};

function searchKey(query: string, productId: string | undefined, typed = false) {
  const base = productId ? `${query}\u0000${productId}` : query;
  return typed ? `${base}\u0000typed` : base;
}

const QUERY_MARK = '\u0001';
function withBoldQuery(template: string, query: string) {
  const [before = '', after = ''] = template.split(QUERY_MARK);
  return <>{before}<strong>{query}</strong>{after}</>;
}

function orderParams(sort: SearchSortMode, direction: SearchSortDirection): Record<string, string> {
  return sort === 'relevance' ? { sort } : { sort, direction };
}

function sameLocation(a: BuyerLocation | undefined, b: BuyerLocation | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return a.latitude === b.latitude && a.longitude === b.longitude;
}

function sameSearchRequest(a: LastSearchParams | null, b: LastSearchParams): boolean {
  if (!a) return false;
  return a.query === b.query
    && a.productId === b.productId
    && a.sort === b.sort
    && a.direction === b.direction
    && Boolean(a.typed) === Boolean(b.typed)
    && sameLocation(a.location, b.location);
}

// UI-26-01: pure stale-response guard shared by clear/abort and in-flight superseding requests.
export function isStaleSearchResponse(aborted: boolean, requestSeq: number, currentSeq: number): boolean {
  return aborted || requestSeq !== currentSeq;
}

export function SearchScreen({
  initialInterestCount = 0,
  hasSession = false,
  reporting = false,
}: {
  initialInterestCount?: number;
  hasSession?: boolean;
  reporting?: boolean;
} = {}) {
  const { locale, t } = useI18n();
  const [interestCount, setInterestCount] = useState(initialInterestCount);
  useEffect(() => { setInterestCount(initialInterestCount); }, [initialInterestCount]);
  // UI-25-01/02/03: live examples backed by active public offers (zero hardcoded empty queries).
  const [liveExamples, setLiveExamples] = useState<SearchExample[]>([]);
  const [only24h, setOnly24h] = useState(false);
  const [filterNow, setFilterNow] = useState<number>(() => Date.now());
  const [openMenuOfferId, setOpenMenuOfferId] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [manualShareUrl, setManualShareUrl] = useState<string | null>(null);
  const shareDialogRef = useRef<HTMLDialogElement>(null);
  const shareCopiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shareTitleId = useId();
  const shareHintId = useId();

  useEffect(() => {
    const update = () => setFilterNow(Date.now());
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => () => {
    if (shareCopiedTimer.current !== null) clearTimeout(shareCopiedTimer.current);
  }, []);

  useEffect(() => {
    if (manualShareUrl) shareDialogRef.current?.showModal();
  }, [manualShareUrl]);

  const handleShareOffer = useCallback(async (offer: SearchOffer) => {
    const url = buildCanonicalShareUrl(window.location.origin, `/offers/${offer.id}`);
    const title = buildOfferShareTitle(offer);
    const result = await sharePublicLink({ title, url });
    if (shareCopiedTimer.current !== null) clearTimeout(shareCopiedTimer.current);
    if (result === 'copied') {
      setShareCopied(true);
      shareCopiedTimer.current = setTimeout(() => {
        shareCopiedTimer.current = null;
        setShareCopied(false);
      }, 2500);
    } else if (result === 'manual') {
      setManualShareUrl(url);
    }
  }, []);

  const addressParams = useSearchParams();
  const addressQuery = addressParams.get('q') ?? '';
  const productParam = addressParams.get('product');
  const addressProduct = productParam !== null && searchProductIdSchema.safeParse(productParam).success ? productParam : undefined;
  const addressTyped = addressParams.get('typed') === '1';
  const addressKey = addressQuery ? searchKey(addressQuery, addressProduct, addressTyped) : '';

  const [query, setQuery] = useState(addressQuery);
  const [selected, setSelected] = useState<SuggestedProduct | null>(addressProduct ? { id: addressProduct, name: addressQuery } : null);
  const [searchedProductId, setSearchedProductId] = useState<string | undefined>(addressProduct);
  const [suggestFocused, setSuggestFocused] = useState(false);
  const [suggestDismissed, setSuggestDismissed] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const fieldRef = useRef<HTMLDivElement>(null);
  const touchSessionRef = useRef(false);
  const scrolledRef = useRef(false);

  const [state, setState] = useState<SearchState>(addressQuery ? { kind: 'loading' } : { kind: 'initial' });
  const [started, setStarted] = useState(Boolean(addressQuery));
  const favourites = useFavourites(null, started);
  const [favouriteTargetId, setFavouriteTargetId] = useState<string | null>(null);
  const [ready, setReady] = useState(Boolean(addressQuery));
  const [searchedQuery, setSearchedQuery] = useState('');
  const [searchedTyped, setSearchedTyped] = useState(false);
  const [shown, setShown] = useState<SearchResponse | null>(null);
  const [fallbackSuggestion, setFallbackSuggestion] = useState<{ query: string; productId?: string } | null>(null);
  const writtenQuery = useRef<string | null>(null);
  const [locationState, setLocationState] = useState<BuyerLocationState>({ kind: 'not_enabled' });
  const [sort, setSort] = useState<SearchSortMode>('relevance');
  const [direction, setDirection] = useState<SearchSortDirection>(NATURAL_SORT_DIRECTION.relevance);
  const [distanceNotice, setDistanceNotice] = useState(false);
  const [viewMode, setViewMode] = useSearchViewMode();

  const pending = useRef(false);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const localeAbortRef = useRef<AbortController | null>(null);
  const pendingIntent = useRef<{ entry: SearchIntent; key: string } | null>(null);
  const suppression = useRef(new IntentSuppression());
  const lastSearch = useRef<LastSearchParams | null>(null);
  const localeRef = useRef(locale);
  const previousLocaleRef = useRef(locale);
  const preferencesRef = useRef({ sort, direction });
  const locationRef = useRef<BuyerLocation | undefined>(undefined);
  const shownTestModeRef = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const loading = state.kind === 'loading';

  useEffect(() => { localeRef.current = locale; }, [locale]);
  useEffect(() => { preferencesRef.current = { sort, direction }; }, [sort, direction]);
  useEffect(() => { shownTestModeRef.current = shown?.testMode === true; }, [shown]);
  useEffect(() => () => {
    searchAbortRef.current?.abort();
    localeAbortRef.current?.abort();
  }, []);

  // UI-25-01/02/03: load up to 5 real active-offer examples on Search Home; switching locale refreshes labels without touching user input.
  useEffect(() => {
    if (started) return;
    const controller = new AbortController();
    void fetch(`/api/search/examples?locale=${locale}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return [];
        const parsed = searchExamplesResponseSchema.safeParse(await response.json());
        return parsed.success ? parsed.data.examples : [];
      })
      .then((examples) => {
        if (!controller.signal.aborted) setLiveExamples(examples);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLiveExamples([]);
      });
    return () => { controller.abort(); };
  }, [locale, started]);

  useEffect(() => {
    let active = true;
    const refreshInterests = async () => {
      try {
        const response = await fetch(`/api/interests?locale=${localeRef.current}`, { cache: 'no-store' });
        if (!active) return;
        if (response.status === 401) { setInterestCount(0); return; }
        if (!response.ok) return;
        const parsed = interestsResponseSchema.parse(await response.json());
        if (active) setInterestCount(parsed.interests.length);
      } catch {
        // Optional shortcut stays silent on transient errors.
      }
    };
    const abortAndInvalidate = (reason: TestModeInvalidationReason) => {
      searchSeqRef.current += 1;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      localeAbortRef.current?.abort();
      localeAbortRef.current = null;
      pending.current = false;
      if (shownTestModeRef.current || reason === 'revoked' || reason === 'exit' || reason === 'revalidation_failed') {
        clearLastSearchState();
        clearOfferDistance();
        lastSearch.current = null;
        setShown(null);
        setState({ kind: 'initial' });
        setStarted(false);
      }
    };
    const offGuard = subscribeTestModeInvalidation((reason) => {
      abortAndInvalidate(reason);
    });
    const off = watchSessionChanges((revalidate) => {
      abortAndInvalidate('session_change');
      if (!revalidate) { setInterestCount(0); return; }
      void refreshInterests();
    });
    if (hasSession && !started) void refreshInterests();
    return () => { active = false; offGuard(); off(); };
  }, [hasSession, started]);

  // Language change re-reads the currently shown results (without touching user input or repopulating a cleared view).
  useEffect(() => {
    if (previousLocaleRef.current === locale) return;
    previousLocaleRef.current = locale;
    const last = lastSearch.current;
    if (!shown || shown.offers.length === 0 || !last) return;
    localeAbortRef.current?.abort();
    const controller = new AbortController();
    localeAbortRef.current = controller;
    const seq = searchSeqRef.current;
    const authGen = getTestModeGeneration();
    const request = last.location
      ? fetch(`/api/search?locale=${locale}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: last.query, ...(last.productId ? { productId: last.productId } : {}), buyerLocation: last.location, ...orderRequestFields(last.sort, last.direction), ...(last.typed ? {} : { correct: true }) }),
        cache: 'no-store',
        signal: controller.signal,
      })
      : fetch(`/api/search?${new URLSearchParams({ q: last.query, ...(last.productId ? { product_id: last.productId } : {}), locale, ...orderParams(last.sort, last.direction), ...(last.typed ? {} : { correct: '1' }) })}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
    void request
      .then(async (response) => {
        if (controller.signal.aborted || seq !== searchSeqRef.current || authGen !== getTestModeGeneration() || !response.ok) return null;
        const json: unknown = await response.json();
        if (controller.signal.aborted || seq !== searchSeqRef.current || authGen !== getTestModeGeneration()) return null;
        return searchResponseSchema.parse(json);
      })
      .then((localized) => {
        if (controller.signal.aborted || seq !== searchSeqRef.current || authGen !== getTestModeGeneration() || !localized) return;
        if (localized.testMode === true && !isTestModeAuthorized()) {
          clearLastSearchState();
          setShown(null);
          setState({ kind: 'initial' });
          setStarted(false);
          return;
        }
        const byId = new Map(localized.offers.map((offer) => [offer.id, offer]));
        setShown((current) => current && ({
          ...current,
          offers: current.offers.map((offer) => {
            const fresh = byId.get(offer.id);
            return { ...offer, pack: fresh ? fresh.pack : offer.pack, price: fresh?.price ?? offer.price, sellerCommentTranslation: fresh?.sellerCommentTranslation };
          }),
        }));
      })
      .catch(() => undefined);
    return () => { controller.abort(); };
  }, [locale, shown]);

  const executeSearch = useCallback(async (
    rawQuery: string,
    buyerLocation: BuyerLocation | undefined,
    requestedSort: SearchSortMode,
    requestedDirection: SearchSortDirection,
    productId?: string,
    entry?: SearchIntent,
    typed?: boolean,
  ) => {
    const fellBack = requestedSort === 'distance' && !buyerLocation;
    const mode = fellBack ? 'relevance' : requestedSort;
    const order = fellBack ? NATURAL_SORT_DIRECTION.relevance : requestedDirection;
    if (fellBack) {
      setSort(mode);
      setDirection(order);
    }
    const parsed = searchQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      setState({ kind: 'validation' });
      input.current?.focus();
      return;
    }

    const asTyped = typed === true && entry === undefined;
    const nextParams: LastSearchParams = {
      query: parsed.data,
      productId,
      location: buyerLocation,
      sort: mode,
      direction: order,
      ...(asTyped ? { typed: true } : {}),
    };
    if (pending.current && sameSearchRequest(lastSearch.current, nextParams)) {
      return;
    }

    searchAbortRef.current?.abort();
    localeAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = ++searchSeqRef.current;
    const authGen = getTestModeGeneration();
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);

    const intentId = intentKey(parsed.data, productId);
    if (entry !== undefined) pendingIntent.current = { entry, key: intentId };
    const carried = pendingIntent.current !== null && pendingIntent.current.key === intentId ? pendingIntent.current : null;
    const intent = carried !== null && !suppression.current.isSuppressed(intentId) ? carried.entry : undefined;

    pending.current = true;
    clearOfferDistance();
    const previousLocation = lastSearch.current?.location;
    if (previousLocation && (previousLocation.latitude !== buyerLocation?.latitude || previousLocation.longitude !== buyerLocation?.longitude)) {
      setShown(null);
    }
    lastSearch.current = nextParams;
    setStarted(true);
    setSearchedQuery(parsed.data);
    setSearchedTyped(asTyped);
    setSearchedProductId(productId);
    setFallbackSuggestion(null);
    setState({ kind: 'loading' });

    try {
      const response = buyerLocation
        ? await fetch(`/api/search?locale=${localeRef.current}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: parsed.data, ...(productId ? { productId } : {}), buyerLocation, ...orderRequestFields(mode, order), ...(intent ? { intent } : {}), ...(asTyped ? {} : { correct: true }) }),
          cache: 'no-store',
          signal: controller.signal,
        })
        : await fetch(`/api/search?${new URLSearchParams({ q: parsed.data, ...(productId ? { product_id: productId } : {}), locale: localeRef.current, ...orderParams(mode, order), ...(intent ? { intent } : {}), ...(asTyped ? {} : { correct: '1' }) })}`, {
          cache: 'no-store',
          signal: controller.signal,
        });

      if (isStaleSearchResponse(controller.signal.aborted, seq, searchSeqRef.current) || authGen !== getTestModeGeneration()) return;

      if (response.status === 400) {
        if (carried !== null) pendingIntent.current = null;
        setState({ kind: 'validation' });
        return;
      }
      if (!response.ok) throw new Error('Search unavailable');
      const json: unknown = await response.json();
      if (isStaleSearchResponse(controller.signal.aborted, seq, searchSeqRef.current) || authGen !== getTestModeGeneration()) return;
      const result = searchResponseSchema.parse(json);

      if (carried !== null) {
        if (intent !== undefined) suppression.current.markRecorded(intentId);
        pendingIntent.current = null;
      }
      if (result.testMode === true) {
        clearLastSearchState();
        if (!isTestModeAuthorized()) {
          lastSearch.current = null;
          setShown(null);
          setState({ kind: 'initial' });
          setStarted(false);
          return;
        }
      }
      setState({ kind: 'success', result });
      setShown(result);
      setFilterNow(Date.now());
      setOpenMenuOfferId(null);

      writtenQuery.current = searchKey(parsed.data, productId, asTyped);
      const current = new URLSearchParams(window.location.search);
      if (window.location.pathname === '/' && (current.get('q') !== parsed.data || (current.get('product') ?? undefined) !== productId || (current.get('typed') === '1') !== asTyped)) {
        window.history.replaceState(null, '', `/?${new URLSearchParams({ q: parsed.data, ...(productId ? { product: productId } : {}), ...(asTyped ? { typed: '1' } : {}) })}`);
      }
    } catch {
      if (seq !== searchSeqRef.current) return;
      if (controller.signal.aborted && searchAbortRef.current !== controller) return;
      setState({ kind: 'error' });
      setShown(null);
    } finally {
      window.clearTimeout(timeoutId);
      if (seq === searchSeqRef.current) {
        pending.current = false;
      }
    }
  }, []);

  // Marketplace UI v5: clear (×) resets ONLY the query and active search results/URL,
  // aborts in-flight requests so stale responses never repopulate, keeps active sort/filter preferences, and focuses input.
  const clearSearch = useCallback(() => {
    searchSeqRef.current += 1;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    localeAbortRef.current?.abort();
    localeAbortRef.current = null;
    pending.current = false;
    lastSearch.current = null;
    pendingIntent.current = null;
    clearLastSearchState();
    clearOfferDistance();

    setQuery('');
    setSelected(null);
    setSearchedQuery('');
    setSearchedProductId(undefined);
    setSearchedTyped(false);
    setShown(null);
    setFallbackSuggestion(null);
    setOpenMenuOfferId(null);
    setDistanceNotice(false);
    setSuggestDismissed(false);
    setActiveSuggestion(-1);
    setState({ kind: 'initial' });
    setStarted(false);

    writtenQuery.current = '';
    if (typeof window !== 'undefined' && window.location.pathname === '/' && window.location.search !== '') {
      window.history.replaceState(null, '', '/');
    }

    input.current?.focus();
    requestAnimationFrame(() => input.current?.focus());
  }, []);

  useEffect(() => {
    if (addressKey === writtenQuery.current) return;
    const timer = window.setTimeout(() => {
      writtenQuery.current = addressKey;
      const stored = readLastSearchState();
      const hasCoordinates = locationRef.current !== undefined;
      if (addressQuery) {
        setQuery(addressQuery);
        setSelected(addressProduct ? { id: addressProduct, name: addressQuery } : null);
        const preferences = stored && stored.query === addressQuery ? normalizeGeoDependentState(stored, hasCoordinates) : null;
        if (preferences) {
          setSort(preferences.sort);
          setDirection(preferences.direction);
          preferencesRef.current = { sort: preferences.sort, direction: preferences.direction };
        }
        const next = preferences ?? preferencesRef.current;
        const arrived = consumeFirstEntryHandoff(addressQuery, undefined, addressProduct);
        if (arrived !== null) pendingIntent.current = { entry: arrived, key: intentKey(addressQuery, addressProduct) };
        void executeSearch(addressQuery, locationRef.current, next.sort, next.direction, addressProduct, undefined, addressTyped);
      } else if (stored) {
        const preferences = normalizeGeoDependentState(stored, hasCoordinates);
        setQuery(preferences.query);
        setSelected(preferences.productId ? { id: preferences.productId, name: preferences.query } : null);
        setSort(preferences.sort);
        setDirection(preferences.direction);
        preferencesRef.current = { sort: preferences.sort, direction: preferences.direction };
        void executeSearch(preferences.query, locationRef.current, preferences.sort, preferences.direction, preferences.productId, undefined, preferences.typed === true);
      } else {
        setQuery('');
        setSelected(null);
        setShown(null);
        setStarted(false);
        setSearchedQuery('');
        setState({ kind: 'initial' });
      }
      setReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [executeSearch, addressQuery, addressProduct, addressKey, addressTyped]);

  useEffect(() => {
    if (!searchedQuery) return;
    if (shown?.testMode === true) {
      clearLastSearchState();
      return;
    }
    if (!shown) return;
    writeLastSearchState({ query: searchedQuery, sort, direction, ...(searchedProductId ? { productId: searchedProductId } : {}), ...(searchedTyped ? { typed: true as const } : {}) });
  }, [searchedQuery, searchedProductId, searchedTyped, sort, direction, shown]);

  function requestBuyerLocation(): Promise<BuyerLocation | null> {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        setLocationState({ kind: 'error' });
        resolve(null);
        return;
      }
      setLocationState({ kind: 'requesting' });
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const parsed = buyerLocationSchema.safeParse({ latitude: position.coords.latitude, longitude: position.coords.longitude });
          setLocationState(parsed.success ? { kind: 'enabled', point: parsed.data } : { kind: 'error' });
          resolve(parsed.success ? parsed.data : null);
        },
        () => {
          setLocationState({ kind: 'error' });
          resolve(null);
        },
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
      );
    });
  }

  const buyerLocation = locationState.kind === 'enabled' ? locationState.point : undefined;
  useEffect(() => { locationRef.current = buyerLocation; }, [buyerLocation]);

  const selectedProductId = selected && query.trim() === selected.name ? selected.id : undefined;
  const suggestions = useProductSuggestions(query, locale, suggestFocused && !selectedProductId);
  const suggestOpen = suggestFocused && !suggestDismissed && !selectedProductId && suggestions.length > 0;

  useEffect(() => {
    if (!suggestOpen) { scrolledRef.current = false; return; }
    if (started || scrolledRef.current || !touchSessionRef.current) return;
    scrolledRef.current = true;
    fieldRef.current?.scrollIntoView({ block: 'start' });
  }, [suggestOpen, started]);

  const rawOffers = shown?.offers ?? [];
  const visibleOffers = only24h
    ? rawOffers.filter((offer) => isConfirmedWithin24h(offer, filterNow))
    : rawOffers;
  const emptyKind = !loading && state.kind === 'success' && rawOffers.length === 0 && shown ? (shown.resolvedProduct ? 'Known' : 'Unknown') : null;
  const filteredEmpty24h = !loading && state.kind === 'success' && rawOffers.length > 0 && visibleOffers.length === 0 && only24h;

  // UI-26-03: fallback fuzzy catalog suggestion when 0 results occurred and server didn't attach a suggestion.
  useEffect(() => {
    if (emptyKind !== 'Unknown' || !shown || shown.suggestion) {
      return;
    }
    const text = shown.query.trim();
    if (text.length < 3) return;
    const controller = new AbortController();
    const seq = searchSeqRef.current;
    void fetch(`/api/catalog/suggestions?${new URLSearchParams({ q: text, locale })}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json()) as { suggestions?: SuggestedProduct[] };
        const top = Array.isArray(body.suggestions) ? body.suggestions[0] : undefined;
        if (!top) return null;
        if (top.name.trim().toLocaleLowerCase() === text.toLocaleLowerCase()) return null;
        return { query: top.name, productId: top.id };
      })
      .then((found) => {
        if (!controller.signal.aborted && seq === searchSeqRef.current) {
          setFallbackSuggestion(found);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && seq === searchSeqRef.current) {
          setFallbackSuggestion(null);
        }
      });
    return () => { controller.abort(); };
  }, [emptyKind, shown, locale]);

  function changeQuery(value: string) {
    setQuery(value);
    setSuggestDismissed(false);
    setActiveSuggestion(-1);
    if (selected && value.trim() !== selected.name) setSelected(null);
  }

  function chooseSuggestion(suggestion: SuggestedProduct) {
    if (loading) return;
    setSelected(suggestion);
    setQuery(suggestion.name);
    setSuggestDismissed(true);
    setActiveSuggestion(-1);
    input.current?.blur();
    void executeSearch(suggestion.name, buyerLocation, sort, direction, suggestion.id, 'suggestion');
  }

  function onQueryKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!suggestOpen) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveSuggestion((index) => (index + 1) % suggestions.length); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveSuggestion((index) => (index <= 0 ? suggestions.length - 1 : index - 1)); }
    else if (event.key === 'Enter' && activeSuggestion >= 0) { event.preventDefault(); chooseSuggestion(suggestions[activeSuggestion]!); }
    else if (event.key === 'Escape') { event.preventDefault(); setSuggestDismissed(true); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuggestDismissed(true);
    setActiveSuggestion(-1);
    await executeSearch(query, buyerLocation, sort, direction, selectedProductId, 'submit');
  }

  function quickSearch(example: SearchExample) {
    if (loading) return;
    setQuery(example.label);
    setSelected(example.productId ? { id: example.productId, name: example.label } : null);
    void executeSearch(example.query, buyerLocation, sort, direction, example.productId, 'chip');
  }

  function applyOrder(nextSort: SearchSortMode, nextDirection: SearchSortDirection, location: BuyerLocation | undefined) {
    setSort(nextSort);
    setDirection(nextDirection);
    if (lastSearch.current) {
      void executeSearch(lastSearch.current.query, location, nextSort, nextDirection, lastSearch.current.productId, undefined, lastSearch.current.typed);
    }
  }

  async function chooseCriterion(criterion: SearchSortMode, requestedDirection?: SearchSortDirection) {
    if (loading || locationState.kind === 'requesting') return;
    setDistanceNotice(false);
    const nextDirection = requestedDirection
      ?? (criterion === sort ? (direction === 'asc' ? 'desc' : 'asc') : NATURAL_SORT_DIRECTION[criterion]);
    if (criterion === 'distance' && !buyerLocation) {
      const point = await requestBuyerLocation();
      if (point) {
        applyOrder('distance', nextDirection, point);
      } else {
        setDistanceNotice(true);
        if (sort !== 'relevance') {
          applyOrder('relevance', NATURAL_SORT_DIRECTION.relevance, undefined);
        }
      }
      return;
    }
    applyOrder(criterion, nextDirection, buyerLocation);
  }

  // UI-28-01: standalone distance lookup when only 1 offer is shown (sort dropdown is hidden).
  async function revealSingleDistance() {
    if (loading || locationState.kind === 'requesting' || !lastSearch.current) return;
    setDistanceNotice(false);
    const point = await requestBuyerLocation();
    if (point) {
      applyOrder(sort, direction, point);
    } else {
      setDistanceNotice(true);
    }
  }

  function resetSort() {
    if (loading || locationState.kind === 'requesting' || sort === 'relevance') return;
    setDistanceNotice(false);
    applyOrder('relevance', NATURAL_SORT_DIRECTION.relevance, buyerLocation);
  }

  const trimmedQuery = query.trim();
  const showCompactSubmit = trimmedQuery !== '' && (trimmedQuery !== searchedQuery || selectedProductId !== searchedProductId || state.kind === 'error');

  const form = (compact: boolean) => (
    <form role="search" aria-label={t('search.area')} onSubmit={submit} noValidate
      style={{ display: 'flex', alignItems: 'center', gap: 8, flex: compact ? 1 : 'none', minWidth: 0 }}>
      <label htmlFor="product-query" className="vh">{t('search.question')}</label>
      <div ref={fieldRef} style={{ position: 'relative', flex: 1, minWidth: 0, scrollMarginTop: 12 }}>
        <div className={compact ? `inp ${design.searchField}` : 'inp'} style={compact
          ? undefined
          : { flex: 1, minWidth: 0 }}>
          {compact ? <SearchIcon name="search" /> : <Ic name="search" className="c2" />}
          <input
            ref={input}
            id="product-query"
            name="q"
            type="search"
            placeholder={t('search.placeholder')}
            value={query}
            readOnly={loading}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={onQueryKey}
            onFocus={() => setSuggestFocused(true)}
            onBlur={() => { setSuggestFocused(false); touchSessionRef.current = false; }}
            onPointerDown={(event) => { touchSessionRef.current = event.pointerType === 'touch'; }}
            aria-autocomplete="list"
            aria-controls={suggestOpen ? 'product-suggestions' : undefined}
            aria-activedescendant={activeSuggestion >= 0 && suggestOpen ? `product-suggestions-option-${activeSuggestion}` : undefined}
            aria-invalid={state.kind === 'validation'}
            aria-describedby={state.kind === 'validation' ? 'search-validation' : undefined}
            autoComplete="off"
            enterKeyHint="search"
          />
          {query && (
            <button
              type="button"
              className="ib"
              aria-label={t('search.clear')}
              style={{ width: 44, height: 44, margin: compact ? 0 : '0 -12px 0 0' }}
              onClick={clearSearch}
            >
              {compact ? <SearchIcon name="close" /> : <Ic name="close" className="c2" />}
            </button>
          )}
          {compact && showCompactSubmit && (
            <button
              type="submit"
              className={design.go}
              aria-label={t('search.submit')}
              data-testid="compact-search-submit"
              disabled={loading}
            >
              <SearchIcon name="arrow" />
            </button>
          )}
        </div>
        {suggestOpen && <ProductSuggestionList id="product-suggestions" label={t('card.suggestions')} suggestions={suggestions} activeIndex={activeSuggestion} onChoose={chooseSuggestion} query={query} />}
      </div>
    </form>
  );

  const validation = state.kind === 'validation' && <div className="fld"><p id="search-validation" className="emsg" role="alert"><Ic name="alert" />{t('search.validation')}</p></div>;

  if (!ready) {
    return <BuyerScreen section="search"><main className="body" aria-busy="true" /></BuyerScreen>;
  }

  if (!started) {
    const invalid = state.kind === 'validation';
    return (
      <BuyerScreen section="search" className={design.screen}>
        <header className={home.top}><KaidaWordmark /></header>
        <main className={`body ${home.body}`}>
          <form role="search" aria-label={t('search.area')} onSubmit={submit} noValidate className={home.form}>
            <h1 className={home.title}>{t('search.homeTitle')}</h1>
            <div ref={fieldRef} className={home.field} data-invalid={invalid || undefined}>
              <SearchIcon name="search" />
              <input
                ref={input}
                id="product-query"
                name="q"
                type="search"
                aria-label={t('search.question')}
                placeholder={t('search.homePlaceholder')}
                value={query}
                readOnly={loading}
                onChange={(event) => changeQuery(event.target.value)}
                onKeyDown={onQueryKey}
                onFocus={() => setSuggestFocused(true)}
                onBlur={() => { setSuggestFocused(false); touchSessionRef.current = false; }}
                onPointerDown={(event) => { touchSessionRef.current = event.pointerType === 'touch'; }}
                aria-autocomplete="list"
                aria-controls={suggestOpen ? 'product-suggestions' : undefined}
                aria-activedescendant={activeSuggestion >= 0 && suggestOpen ? `product-suggestions-option-${activeSuggestion}` : undefined}
                aria-invalid={invalid}
                aria-describedby={invalid ? 'search-validation' : undefined}
                autoComplete="off"
                enterKeyHint="search"
              />
              {query && (
                <button type="button" className={home.clear} aria-label={t('search.clear')} onClick={clearSearch}>
                  <SearchIcon name="close" />
                </button>
              )}
              {trimmedQuery !== '' && (
                <button type="submit" className={home.go} aria-label={t('search.submit')} disabled={loading}>
                  <SearchIcon name="arrow" />
                </button>
              )}
            </div>
            {invalid && <p id="search-validation" className={home.error} role="alert"><SearchIcon name="alert" />{t('search.validation')}</p>}
            {suggestOpen && (
              <div className={home.suggestions}>
                <span className={home.label} aria-hidden="true">{t('search.catalogProducts')}</span>
                <ProductSuggestionList id="product-suggestions" label={t('card.suggestions')} suggestions={suggestions} activeIndex={activeSuggestion} onChoose={chooseSuggestion} variant="rows" query={query} />
              </div>
            )}
          </form>
          {liveExamples.length > 0 && (
            <div className={home.popular} data-testid="search-live-examples">
              <span className={home.label} id="popular-queries-label">{t('search.popularQueries')}</span>
              <div className="chips" aria-labelledby="popular-queries-label" role="group">
                {liveExamples.map((example) => (
                  <button
                    key={example.productId ?? example.query}
                    type="button"
                    className={`chip ${home.chip}`}
                    lang={example.nameLocale}
                    disabled={loading}
                    onClick={() => quickSearch(example)}
                  >
                    {example.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {interestCount > 0 && (
            <Link href="/for-you" className={home.forYouLink} data-testid="home-for-you-link">
              <span className={home.forYouText}>
                <span className={home.forYouTitle}>{t('forYou.homeLink', { count: interestCount })}</span>
                <span className={home.forYouHint}>{t('forYou.homeHint')}</span>
              </span>
              <SearchIcon name="right" />
            </Link>
          )}
        </main>
      </BuyerScreen>
    );
  }

  const showsStraightDistance = shown?.distanceBasis !== 'road'
    && visibleOffers.some((offer) => offer.routeAvailable && offer.distanceMeters !== undefined);
  const feedback = loading
    ? t('search.loadingOffers')
    : state.kind === 'success'
      ? visibleOffers.length === 0 ? '' : offerCount(locale, visibleOffers.length)
      : '';
  const didYouMean = emptyKind !== null && shown ? (shown.suggestion ?? fallbackSuggestion) : null;
  const mixedUnits = rawOffers.length > 1 && hasMixedPriceUnits(rawOffers);
  const nearActive = sort === 'distance' && direction === 'asc';
  const toggleNearFilter = () => {
    if (nearActive) {
      resetSort();
    } else {
      void chooseCriterion('distance', 'asc');
    }
  };

  const focusAndSelectInput = () => {
    input.current?.focus();
    input.current?.select();
  };

  const shareOverlay = (
    <>
      {favourites.modal}
      {shareCopied && typeof document !== 'undefined' && createPortal(
        <div className={`${offerStyles.tokens} ${shareStyles.toast}`} role="status" aria-live="polite" data-testid="share-copied-toast">
          {t('share.copied')}
        </div>,
        document.body,
      )}
      <dialog
        ref={shareDialogRef}
        className={shareStyles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={shareTitleId}
        aria-describedby={shareHintId}
        data-testid="share-manual-dialog"
        onClose={() => setManualShareUrl(null)}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right
              || event.clientY < bounds.top || event.clientY > bounds.bottom) {
            event.currentTarget.close();
          }
        }}
      >
        <h2 id={shareTitleId}>{t('share.manualTitle')}</h2>
        <p id={shareHintId}>{t('share.manualHint')}</p>
        <input
          type="text"
          readOnly
          value={manualShareUrl ?? ''}
          aria-label={t('share.linkLabel')}
          onFocus={(event) => { event.currentTarget.select(); event.currentTarget.scrollLeft = 0; }}
          onClick={(event) => { event.currentTarget.select(); event.currentTarget.scrollLeft = 0; }}
        />
        <button className={shareStyles.close} type="button" onClick={() => shareDialogRef.current?.close()}>
          {t('share.close')}
        </button>
      </dialog>
    </>
  );

  return (
    <BuyerScreen
      section="search"
      className={design.screen}
      overlay={shareOverlay}
      top={<header className={design.header}>{form(true)}</header>}
    >
      <main className={`body ${design.results}`} data-geo-denied={distanceNotice || undefined} aria-busy={loading || undefined}>
        {validation}
        {distanceNotice && (
          <div className={design.geoNotice} role="alert">
            <SearchIcon name="alert" />
            <div><p><strong>{t('search.distanceUnavailable')}</strong> {t('search.distanceDenied')}</p>
              <button type="button" onClick={() => void (rawOffers.length === 1 ? revealSingleDistance() : chooseCriterion('distance', 'asc'))} disabled={loading || locationState.kind === 'requesting'}>{t('search.geoRetry')}</button>
            </div>
          </div>
        )}
        {shown?.correction && (
          <div role="status" className={design.correctionNotice}>
            <div><SearchIcon name="alert" /><p>{withBoldQuery(t('search.correctionShown', { query: QUERY_MARK, original: shown.correction.from }), shown.correction.to)}</p></div>
            <Link
              href={`/?${new URLSearchParams({ q: shown.correction.from, ...(searchedProductId ? { product: searchedProductId } : {}), typed: '1' })}`}
              className={design.noticeLink}
            >{t('search.correctionInstead', { query: shown.correction.from })}</Link>
          </div>
        )}
        {rawOffers.length > 0 && (
          <div className={design.orderRow}>
            <span aria-hidden="true" className={design.count}>{t('search.foundCount', { count: visibleOffers.length })}</span>
            <div className={design.filterRow}>
              <div className={design.filterBar} role="group" aria-label={t('search.filterBar')} data-testid="search-filter-bar">
                <button
                  type="button"
                  className={design.filterChip}
                  data-testid="filter-near-btn"
                  aria-pressed={nearActive}
                  aria-busy={locationState.kind === 'requesting' || undefined}
                  disabled={loading || locationState.kind === 'requesting'}
                  onClick={toggleNearFilter}
                >
                  <SearchIcon name="pin" size={16} />
                  <span>{t('search.filterNear')}</span>
                </button>
                <button
                  type="button"
                  className={design.filterChip}
                  data-testid="filter-24h-btn"
                  aria-pressed={only24h}
                  disabled={loading}
                  onClick={() => {
                    setFilterNow(Date.now());
                    setOpenMenuOfferId(null);
                    setOnly24h((prev) => !prev);
                  }}
                >
                  <SearchIcon name="clock" size={16} />
                  <span>{t('search.filterConfirmed24h')}</span>
                </button>
              </div>
              {rawOffers.length > 1 && (
                <SortControl
                  align="end"
                  sort={sort}
                  direction={direction}
                  mixedUnits={mixedUnits}
                  busy={locationState.kind === 'requesting'}
                  disabled={loading || locationState.kind === 'requesting'}
                  onChoose={(criterion, nextDirection) => void chooseCriterion(criterion, nextDirection)}
                  onReset={resetSort}
                />
              )}
            </div>
            <div className={design.orderControls}>
              <div
                className={design.viewSwitcher}
                role="group"
                aria-label={t('search.viewMode')}
                data-testid="search-view-switcher"
              >
                <button
                  type="button"
                  className={design.viewSwitcherBtn}
                  aria-pressed={viewMode === 'grid'}
                  data-testid="view-mode-grid"
                  onClick={() => setViewMode('grid')}
                >
                  <KaidaIcon name="grid" size={16} />
                  <span>{t('search.viewGrid')}</span>
                </button>
                <button
                  type="button"
                  className={design.viewSwitcherBtn}
                  aria-pressed={viewMode === 'compare'}
                  data-testid="view-mode-compare"
                  onClick={() => setViewMode('compare')}
                >
                  <KaidaIcon name="list" size={16} />
                  <span>{t('search.viewCompare')}</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {filteredEmpty24h && (
          <div className={design.filterEmptyBox} role="status" data-testid="search-24h-empty">
            <h2 className="h3" style={{ margin: 0 }}>{t('search.filterEmpty24hTitle')}</h2>
            <p className="t c2" style={{ margin: 0 }}>{t('search.filterEmpty24hHint')}</p>
            <button
              type="button"
              className={design.didYouMean}
              data-testid="reset-24h-filter"
              onClick={() => setOnly24h(false)}
            >
              {t('search.filterReset24h')}
            </button>
          </div>
        )}
        {loading && visibleOffers.length === 0 && <div className={design.orderRow} aria-hidden="true"><span className="sk" style={{ width: 140, height: 14 }} /><span className="sk" style={{ width: 130, height: 20 }} /></div>}
        <div role="status" aria-live="polite" aria-atomic="true" className={emptyKind ? undefined : loading || visibleOffers.length > 0 ? 'vh' : undefined}
          style={emptyKind ? { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center', padding: '24px 8px 0' } : undefined}>
          {emptyKind && shown ? (
            <>
              <h2 className="h3" style={{ margin: 0, overflowWrap: 'anywhere', textWrap: 'balance' }}>
                {emptyKind === 'Known'
                  ? t('search.emptyKnownTitle', { query: shown.resolvedProduct?.name ?? shown.query })
                  : t('search.emptyUnknownTitle', { query: shown.query })}
              </h2>
              <p className="t c2" style={{ margin: 0, maxWidth: '34ch' }}>{t(`search.empty${emptyKind}Hint`)}</p>
            </>
          ) : (
            <p className="c">{feedback}</p>
          )}
        </div>
        {didYouMean && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '0 8px' }}>
            <button
              type="button"
              className={design.didYouMean}
              data-testid="search-did-you-mean"
              onClick={() => {
                setQuery(didYouMean.query);
                setSelected(didYouMean.productId ? { id: didYouMean.productId, name: didYouMean.query } : null);
                setSuggestDismissed(true);
                void executeSearch(didYouMean.query, buyerLocation, sort, direction, didYouMean.productId, 'suggestion');
              }}
            >
              {withBoldQuery(t('search.didYouMean', { query: QUERY_MARK }), didYouMean.query)}
            </button>
          </div>
        )}
        {emptyKind === 'Known' && (
          <div className={design.emptyActions} style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', padding: '0 8px' }}>
            <Link href="/nearby" className="btn btn-p w" onClick={markNearbyIntent}><Ic name="pin" className="sm" />{t('search.seeOtherNearby')}</Link>
            <button type="button" className="btn btn-o w" onClick={focusAndSelectInput}><Ic name="pencil" className="sm" />{t('search.editQuery')}</button>
          </div>
        )}
        {emptyKind === 'Unknown' && (
          <div className={design.emptyActions} style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', padding: '0 8px' }}>
            <button type="button" className="btn btn-p w" onClick={focusAndSelectInput}><Ic name="pencil" className="sm" />{t('search.fixQuery')}</button>
          </div>
        )}
        {state.kind === 'error' && (
          <div className={design.errorNotice} role="alert" data-testid="search-error-notice">
            <div><SearchIcon name="alert" /><p>{t('search.error')}</p></div>
            {lastSearch.current && (
              <button type="button" className={design.noticeLink}
                onClick={() => lastSearch.current && void executeSearch(lastSearch.current.query, buyerLocation, lastSearch.current.sort, lastSearch.current.direction, lastSearch.current.productId, undefined, lastSearch.current.typed)}>
                <Ic name="refresh" className="sm" />{t('cabinet.retry')}
              </button>
            )}
          </div>
        )}
        {loading && visibleOffers.length === 0 && <><div style={{ minHeight: 18 }} aria-hidden="true" /><SearchResultSkeletons /></>}
        {showsStraightDistance && <span className={design.distanceNote} id="search-distance-note">{t('offer.distanceStraightLineNote')}</span>}
        {visibleOffers.length > 0 && (
          <>
            <ul
              className={design.offerGrid}
              data-view-mode={viewMode}
              aria-label={t('search.offers')}
              aria-describedby={showsStraightDistance ? 'search-distance-note' : undefined}
            >
              {visibleOffers.map((offer) => {
                const entry = favourites.state.kind === 'ready' ? favourites.state.favourites.find(entry => entry.offerId === offer.id && entry.locationId === offer.location.id) : undefined;
                const active = Boolean(entry);
                const isPending = favourites.pendingId !== null && (favourites.pendingId === offer.id || favourites.pendingId === entry?.id);
                const onToggleSave = (event: React.MouseEvent<HTMLButtonElement>) => {
                  event.stopPropagation();
                  setFavouriteTargetId(offer.id);
                  favourites.toggleOffer(event, { offerId: offer.id, locationId: offer.location.id });
                };
                return (
                  <li key={offer.id}>
                    <SearchResultCard
                      offer={offer}
                      distanceBasis={shown?.distanceBasis}
                      heart={(
                        <button
                          type="button"
                          className={design.heart}
                          data-testid="favourite-heart"
                          data-error={favourites.error && favouriteTargetId === offer.id || undefined}
                          aria-label={active ? t('fav.remove') : t('fav.save')}
                          aria-pressed={active}
                          aria-busy={isPending}
                          disabled={!favourites.available || favourites.pendingId !== null}
                          onClick={onToggleSave}
                        >
                          <SearchIcon name="heart" filled={active} />
                        </button>
                      )}
                      menu={{
                        isSaved: active,
                        saveDisabled: !favourites.available || favourites.pendingId !== null,
                        onToggleSave,
                        onShare: (targetOffer) => void handleShareOffer(targetOffer),
                        reporting: reporting && shown?.testMode !== true,
                        open: openMenuOfferId === offer.id,
                        onOpenChange: (next) => setOpenMenuOfferId(next ? offer.id : null),
                      }}
                    />
                  </li>
                );
              })}
            </ul>
            {viewMode === 'compare' && (
              <SearchCompareTable
                offers={visibleOffers}
                distanceBasis={shown?.distanceBasis}
                describedBy={showsStraightDistance ? 'search-distance-note' : undefined}
                renderHeart={(offer, buttonClassName) => {
                  const entry = favourites.state.kind === 'ready' ? favourites.state.favourites.find(entry => entry.offerId === offer.id && entry.locationId === offer.location.id) : undefined;
                  const active = Boolean(entry);
                  const isPending = favourites.pendingId !== null && (favourites.pendingId === offer.id || favourites.pendingId === entry?.id);
                  return (
                    <button
                      type="button"
                      className={buttonClassName}
                      data-testid="compare-favourite-heart"
                      data-error={favourites.error && favouriteTargetId === offer.id || undefined}
                      aria-label={active ? t('fav.remove') : t('fav.save')}
                      aria-pressed={active}
                      aria-busy={isPending}
                      disabled={!favourites.available || favourites.pendingId !== null}
                      onClick={(event) => {
                        setFavouriteTargetId(offer.id);
                        favourites.toggleOffer(event, { offerId: offer.id, locationId: offer.location.id });
                      }}
                    >
                      <KaidaIcon name="heart" filled={active} size={18} />
                    </button>
                  );
                }}
              />
            )}
          </>
        )}
        {favourites.error && <p role="alert">{t('fav.writeError')}</p>}
        {favourites.unavailable && <p role="status">{t('fav.unavailable')}</p>}
        {favourites.state.kind === 'error' && <div role="alert"><p>{t('fav.loadError')}</p><button type="button" onClick={() => void favourites.reload()}>{t('cabinet.retry')}</button></div>}
      </main>
    </BuyerScreen>
  );
}
