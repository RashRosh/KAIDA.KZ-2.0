'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { offerCount } from '../../../i18n/format';
import { buyerLocationSchema, type BuyerLocation } from '../../../modules/search/contracts/buyer-location.contract';
import {
  NATURAL_SORT_DIRECTION,
  orderRequestFields,
  searchProductIdSchema,
  searchQuerySchema,
  searchResponseSchema,
  type SearchResponse,
  type SearchIntent,
  type SearchSortDirection,
  type SearchSortMode,
} from '../../../modules/search/contracts/search.contract';
import { normalizeGeoDependentState, readLastSearchState, writeLastSearchState } from '../../../modules/search/last-search-state';
import { Ic } from '../../seller/_kaida/ui';
import { watchSessionChanges } from '../../_components/session-change';
import { interestsResponseSchema } from '../../../modules/interests/contracts/interests.contract';
import { BuyerScreen, markNearbyIntent } from './buyer-ui';
import { ProductSuggestionList, useProductSuggestions, type SuggestedProduct } from './product-suggestions';
import { SortControl } from './SortPopover';
import { IntentSuppression, consumeFirstEntryHandoff, intentKey } from './search-intent';
import design from './search-results.module.css';
import home from './search-home.module.css';
import { SearchResultCard, SearchResultSkeletons } from './SearchResultCard';
import { clearOfferDistance } from './offer-distance';
import { KaidaWordmark, SearchIcon } from './SearchIcon';
import { useFavourites } from './use-favourites';

// buyer-screens-mockup · the ordinary Search `/` (interim start: field + popular queries) and results (B01). The search behavior is the one of
// S0 / S7 / S9: explicit submit, optional transient buyer location, popular queries, the query kept in the address.
// Stage 6 Rev 3: an explicit sort control (a popover of three criteria — Расстояние, Цена, Актуальность — each with a
// direction); the selected criterion is the real primary ordering and is applied by a new request (ranking stays a server
// authority). Choosing «Расстояние» is itself the explicit geolocation intent.

type SearchState =
  | { kind: 'initial' | 'loading' | 'validation' | 'error' }
  | { kind: 'success'; result: SearchResponse };

type BuyerLocationState =
  | { kind: 'not_enabled' | 'requesting' | 'error' }
  | { kind: 'enabled'; point: BuyerLocation };

// Stage 6C: at most five curated queries — the first five of the existing set; no popularity data is involved.
const popularSearches = ['Баранина', 'Говядина', 'Мёд', 'Картофель', 'Кумыс'] as const;

function searchKey(query: string, productId: string | undefined, typed = false) {
  const base = productId ? `${query}\u0000${productId}` : query;
  return typed ? `${base}\u0000typed` : base;
}
// search-typo-suggestions: the message with `{query}` set in bold (the corrected query is emphasised in the first line).
const QUERY_MARK = '\u0001';
function withBoldQuery(template: string, query: string) {
  const [before = '', after = ''] = template.split(QUERY_MARK);
  return <>{before}<strong>{query}</strong>{after}</>;
}
// The order fields of a GET request: a relevance Search carries no direction.
function orderParams(sort: SearchSortMode, direction: SearchSortDirection): Record<string, string> {
  return sort === 'relevance' ? { sort } : { sort, direction };
}

export function SearchScreen({ initialInterestCount = 0, hasSession = false }: { initialInterestCount?: number; hasSession?: boolean } = {}) {
  const { locale, t } = useI18n();
  const [interestCount, setInterestCount] = useState(initialInterestCount);
  useEffect(() => { setInterestCount(initialInterestCount); }, [initialInterestCount]);
  // The query kept in the address (replaceState below is synced into the router), so Back from an offer page
  // reopens the same results even when the router restores this page from its cache.
  const addressParams = useSearchParams();
  const addressQuery = addressParams.get('q') ?? '';
  // S15B-3: a Search by a selected catalog Product keeps its id in the address next to the display text.
  const productParam = addressParams.get('product');
  const addressProduct = productParam !== null && searchProductIdSchema.safeParse(productParam).success ? productParam : undefined;
  // search-typo-suggestions: `typed=1` is the buyer's choice «search as typed» for this very query (never a silent default).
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
  // Stage 6C: the Search Home (field + chips, no feed) shows until a deliberate search starts; `ready` is false only
  // while a plain `/` still decides between the Home and the last Search of this tab (storage is read after mount).
  const [started, setStarted] = useState(Boolean(addressQuery));
  const favourites = useFavourites(null, started);
  const [favouriteTargetId, setFavouriteTargetId] = useState<string | null>(null);
  const [ready, setReady] = useState(Boolean(addressQuery));
  const [searchedQuery, setSearchedQuery] = useState('');
  const [searchedTyped, setSearchedTyped] = useState(false);
  const [shown, setShown] = useState<SearchResponse | null>(null);
  const writtenQuery = useRef<string | null>(null);
  const [locationState, setLocationState] = useState<BuyerLocationState>({ kind: 'not_enabled' });
  // Stage 6 Rev 3: the applied sort criterion and its direction (default: actuality, fresher first).
  const [sort, setSort] = useState<SearchSortMode>('relevance');
  const [direction, setDirection] = useState<SearchSortDirection>(NATURAL_SORT_DIRECTION.relevance);
  // Shown after a geolocation denial for «Расстояние»: the order fell back to the actuality.
  const [distanceNotice, setDistanceNotice] = useState(false);
  const pending = useRef(false);
  // S15C / D0 (memory of this page only): the deliberate intent not yet spent by a successful request, and the 60 s repeat suppression.
  const pendingIntent = useRef<{ entry: SearchIntent; key: string } | null>(null);
  const suppression = useRef(new IntentSuppression());
  const lastSearch = useRef<{ query: string; productId?: string; location?: BuyerLocation; sort: SearchSortMode; direction: SearchSortDirection; typed?: boolean } | null>(null);
  const localeRef = useRef(locale);
  const previousLocaleRef = useRef(locale);
  const preferencesRef = useRef({ sort, direction });
  const locationRef = useRef<BuyerLocation | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const loading = state.kind === 'loading';
  useEffect(() => { localeRef.current = locale; }, [locale]);
  useEffect(() => { preferencesRef.current = { sort, direction }; }, [sort, direction]);

  // B-INTEREST-FEED (PO D-1 = A): keep the optional Search Home «Для вас» link synced for signed-in buyers without
  // issuing any request for guests (zero 401 noise, zero flash on Search Home).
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
    const off = watchSessionChanges((revalidate) => {
      if (!revalidate) { setInterestCount(0); return; }
      void refreshInterests();
    });
    if (hasSession && !started) void refreshInterests();
    return () => { active = false; off(); };
  }, [hasSession, started]);

  // A language change re-reads the shown results with the same request (query, location, sort, direction): pack and unit
  // labels and comment translations follow the locale; the applied sorting and the results are kept.
  useEffect(() => {
    if (previousLocaleRef.current === locale) return;
    previousLocaleRef.current = locale;
    const last = lastSearch.current;
    if (!shown || shown.offers.length === 0 || !last) return;
    let active = true;
    const request = last.location
      ? fetch(`/api/search?locale=${locale}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: last.query, ...(last.productId ? { productId: last.productId } : {}), buyerLocation: last.location, ...orderRequestFields(last.sort, last.direction), ...(last.typed ? {} : { correct: true }) }),
        cache: 'no-store',
      })
      : fetch(`/api/search?${new URLSearchParams({ q: last.query, ...(last.productId ? { product_id: last.productId } : {}), locale, ...orderParams(last.sort, last.direction), ...(last.typed ? {} : { correct: '1' }) })}`, { cache: 'no-store' });
    void request
      .then(async (response) => response.ok ? searchResponseSchema.parse(await response.json()) : null)
      .then((localized) => {
        if (!active || !localized) return;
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
    return () => { active = false; };
  }, [locale, shown]);

  const executeSearch = useCallback(async (
    rawQuery: string,
    buyerLocation: BuyerLocation | undefined,
    requestedSort: SearchSortMode,
    requestedDirection: SearchSortDirection,
    productId?: string,
    // S15C / D0: set only by a deliberate action (submit, suggestion, chip); everything else — sort, language, restoration — is silent.
    entry?: SearchIntent,
    // search-typo-suggestions: «search as typed» — the request carries no `correct` flag; a deliberate search (entry) never keeps it.
    typed?: boolean,
  ) => {
    if (pending.current) return;
    // «Расстояние» needs coordinates: without them the request is never sent as `distance` (the API rejects it) — the
    // order falls back to the default relevance and the UI says so (it is the same state, not a hidden one).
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
    // S15C / D0: the deliberate intent waits in memory until a request succeeds, so a retry after a failure carries it again; a
    // repeat of the same key inside the suppression window is sent without it.
    const intentId = intentKey(parsed.data, productId);
    if (entry !== undefined) pendingIntent.current = { entry, key: intentId };
    const carried = pendingIntent.current !== null && pendingIntent.current.key === intentId ? pendingIntent.current : null;
    const intent = carried !== null && !suppression.current.isSuppressed(intentId) ? carried.entry : undefined;
    pending.current = true;
    clearOfferDistance();
    const asTyped = typed === true && entry === undefined;
    const previousLocation = lastSearch.current?.location;
    if (previousLocation && (previousLocation.latitude !== buyerLocation?.latitude || previousLocation.longitude !== buyerLocation?.longitude)) {
      setShown(null);
    }
    lastSearch.current = { query: parsed.data, productId, location: buyerLocation, sort: mode, direction: order, ...(asTyped ? { typed: true } : {}) };
    setStarted(true);
    setSearchedQuery(parsed.data);
    setSearchedTyped(asTyped);
    setSearchedProductId(productId);
    setState({ kind: 'loading' });
    try {
      const response = buyerLocation
        ? await fetch(`/api/search?locale=${localeRef.current}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: parsed.data, ...(productId ? { productId } : {}), buyerLocation, ...orderRequestFields(mode, order), ...(intent ? { intent } : {}), ...(asTyped ? {} : { correct: true }) }),
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        })
        : await fetch(`/api/search?${new URLSearchParams({ q: parsed.data, ...(productId ? { product_id: productId } : {}), locale: localeRef.current, ...orderParams(mode, order), ...(intent ? { intent } : {}), ...(asTyped ? {} : { correct: '1' }) })}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        });
      if (response.status === 400) {
        // an invalid request cannot succeed on a retry: its intent is dropped
        if (carried !== null) pendingIntent.current = null;
        setState({ kind: 'validation' });
        return;
      }
      if (!response.ok) throw new Error('Search unavailable');
      const result = searchResponseSchema.parse(await response.json());
      // The request succeeded: its intent is spent (recorded by the server, or suppressed as a repeat).
      if (carried !== null) {
        if (intent !== undefined) suppression.current.markRecorded(intentId);
        pendingIntent.current = null;
      }
      setState({ kind: 'success', result });
      setShown(result);
      // Keep the query in the address so Back from an Offer page returns to the same results.
      // An address that already holds the query is left alone: a replaceState there would race a navigation that
      // started meanwhile (for example a tap on «Ещё» right after Back).
      writtenQuery.current = searchKey(parsed.data, productId, asTyped);
      const current = new URLSearchParams(window.location.search);
      if (window.location.pathname === '/' && (current.get('q') !== parsed.data || (current.get('product') ?? undefined) !== productId || (current.get('typed') === '1') !== asTyped)) {
        window.history.replaceState(null, '', `/?${new URLSearchParams({ q: parsed.data, ...(productId ? { product: productId } : {}), ...(asTyped ? { typed: '1' } : {}) })}`);
      }
    } catch {
      // Cards of the previous query would read as results of this one: the error replaces them (as in S0).
      setState({ kind: 'error' });
      setShown(null);
    } finally {
      pending.current = false;
    }
  }, []);

  // An address this screen did not write (first open, Back, «Поиск» in the navigation) decides what is shown.
  // Stage 6C: a plain `/` reopens the last Search of this tab, fetched afresh; with none it is the Search Home. Without
  // buyer coordinates every geo-dependent preference is normalized (UI and the tab state are rewritten alike) and the
  // geolocation is never requested here.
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
        // S15C / D0: an arrival from First Entry is the deliberate search; the one-shot handoff is consumed here (never replayed).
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

  // Stage 6C + Rev 3: the last Search of this tab — query, sort and direction only; never results or coordinates.
  useEffect(() => {
    if (!searchedQuery) return;
    writeLastSearchState({ query: searchedQuery, sort, direction, ...(searchedProductId ? { productId: searchedProductId } : {}), ...(searchedTyped ? { typed: true as const } : {}) });
  }, [searchedQuery, searchedProductId, searchedTyped, sort, direction]);

  // Requesting the browser geolocation happens only through an explicit geo intent of the buyer — choosing «Расстояние».
  // On denial or unavailability the ordinary Search keeps working: the order falls back to the actuality.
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

  // S15B-3: the selection holds only while the text is exactly the selected name; any edit drops it.
  const selectedProductId = selected && query.trim() === selected.name ? selected.id : undefined;
  const suggestions = useProductSuggestions(query, locale, suggestFocused && !selectedProductId);
  const suggestOpen = suggestFocused && !suggestDismissed && !selectedProductId && suggestions.length > 0;

  // Search Home only: when the list first opens in a touch session, bring the field block near the top once (the
  // keyboard would cover it otherwise). Mouse / keyboard focus never scrolls; the results view needs no scroll.
  useEffect(() => {
    if (!suggestOpen) { scrolledRef.current = false; return; }
    if (started || scrolledRef.current || !touchSessionRef.current) return;
    scrolledRef.current = true;
    fieldRef.current?.scrollIntoView({ block: 'start' });
  }, [suggestOpen, started]);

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
    // A submitted text closes the list (it would cover the first results); typing opens it again.
    setSuggestDismissed(true);
    setActiveSuggestion(-1);
    await executeSearch(query, buyerLocation, sort, direction, selectedProductId, 'submit');
  }

  function quickSearch(term: string) {
    if (loading) return;
    setQuery(term);
    setSelected(null);
    void executeSearch(term, buyerLocation, sort, direction, undefined, 'chip');
  }

  function applyOrder(nextSort: SearchSortMode, nextDirection: SearchSortDirection, location: BuyerLocation | undefined) {
    setSort(nextSort);
    setDirection(nextDirection);
    if (lastSearch.current) void executeSearch(lastSearch.current.query, location, nextSort, nextDirection, lastSearch.current.productId, undefined, lastSearch.current.typed);
  }

  // A choice applies at once. A new criterion starts with its natural direction; the active one reverses its direction.
  async function chooseCriterion(criterion: SearchSortMode) {
    if (loading || locationState.kind === 'requesting') return;
    setDistanceNotice(false);
    const nextDirection = criterion === sort ? (direction === 'asc' ? 'desc' : 'asc') : NATURAL_SORT_DIRECTION[criterion];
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

  // Search sorting control UX refresh: × returns to the default relevance (no direction); only the sort changes — the query,
  // the selected Product and the buyer location stay.
  function resetSort() {
    if (loading || locationState.kind === 'requesting' || sort === 'relevance') return;
    setDistanceNotice(false);
    applyOrder('relevance', NATURAL_SORT_DIRECTION.relevance, buyerLocation);
  }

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
          // The field stays a searchbox (the existing accessible name and role); the list is announced through these.
          aria-autocomplete="list"
          aria-controls={suggestOpen ? 'product-suggestions' : undefined}
          aria-activedescendant={activeSuggestion >= 0 && suggestOpen ? `product-suggestions-option-${activeSuggestion}` : undefined}
          aria-invalid={state.kind === 'validation'}
          aria-describedby={state.kind === 'validation' ? 'search-validation' : undefined}
          autoComplete="off"
          enterKeyHint="search"
        />
        {query && !loading && (!compact || !distanceNotice) && (
          <button type="button" className="ib" aria-label={t('search.clear')} style={{ width: 44, height: 44, margin: compact ? 0 : '0 -12px 0 0' }}
            onClick={() => { setQuery(''); setSelected(null); input.current?.focus(); }}>{compact ? <SearchIcon name="close" /> : <Ic name="close" className="c2" />}</button>
        )}
      </div>
      {suggestOpen && <ProductSuggestionList id="product-suggestions" label={t('card.suggestions')} suggestions={suggestions} activeIndex={activeSuggestion} onChoose={chooseSuggestion} query={query} />}
      </div>
    </form>
  );

  const validation = state.kind === 'validation' && <div className="fld"><p id="search-validation" className="emsg" role="alert"><Ic name="alert" />{t('search.validation')}</p></div>;

  // Stage 6C: while a plain `/` decides, nothing flashes; then either the Search Home or the results view follows.
  if (!ready) {
    return <BuyerScreen section="search"><main className="body" aria-busy="true" /></BuyerScreen>;
  }

  // Stage 6C Search Home in the D6 / B02 presentation: logo, «Что ищете?», the field and the curated chips; no feed,
  // no caption, no First Entry, no «Продолжить» (a past Search reopens itself, 6C §3.3).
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
              {query && !loading && (
                <button type="button" className={home.clear} aria-label={t('search.clear')}
                  onClick={() => { setQuery(''); setSelected(null); input.current?.focus(); }}><SearchIcon name="close" /></button>
              )}
              {query.trim() !== '' && (
                <button type="submit" className={home.go} aria-label={t('search.submit')} disabled={loading}><SearchIcon name="arrow" /></button>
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
          <div className={home.popular}>
            <span className={home.label} id="popular-queries-label">{t('search.popularQueries')}</span>
            <div className="chips" aria-labelledby="popular-queries-label" role="group">
              {popularSearches.map((term) => (
                <button key={term} type="button" className={`chip ${home.chip}`} disabled={loading} onClick={() => quickSearch(term)}>{term}</button>
              ))}
            </div>
          </div>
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

  const visibleOffers = shown?.offers ?? [];
  const showsStraightDistance = shown?.distanceBasis !== 'road'
    && visibleOffers.some((offer) => offer.routeAvailable && offer.distanceMeters !== undefined);
  const feedback = loading
    ? t('search.loadingOffers')
    : state.kind === 'success'
      ? visibleOffers.length === 0 ? '' : offerCount(locale, visibleOffers.length)
      : '';
  // search-empty-states: a finished search with no Offers; known Product and unresolved query keep their own words.
  const emptyKind = !loading && state.kind === 'success' && visibleOffers.length === 0 && shown ? (shown.resolvedProduct ? 'Known' : 'Unknown') : null;

  return (
    <BuyerScreen
      section="search"
      className={design.screen}
      overlay={favourites.modal}
      top={<header className={design.header}>{form(true)}</header>}
    >
      <main className={`body ${design.results}`} data-geo-denied={distanceNotice || undefined} aria-busy={loading || undefined}>
        {validation}
        {distanceNotice && (
          <div className={design.geoNotice} role="alert">
            <SearchIcon name="alert" />
            <div><p><strong>{t('search.distanceUnavailable')}</strong> {t('search.distanceDenied')}</p>
              <button type="button" onClick={() => void chooseCriterion('distance')} disabled={loading || locationState.kind === 'requesting'}>{t('search.geoRetry')}</button>
            </div>
          </div>
        )}
        {shown?.correction && (
          // Source B03.ST03 presentation; the existing typed-search link keeps its URL and behavior.
          <div role="status" className={design.correctionNotice}>
            <div><SearchIcon name="alert" /><p>{withBoldQuery(t('search.correctionShown', { query: QUERY_MARK, original: shown.correction.from }), shown.correction.to)}</p></div>
            <Link
              href={`/?${new URLSearchParams({ q: shown.correction.from, ...(searchedProductId ? { product: searchedProductId } : {}), typed: '1' })}`}
              className={design.noticeLink}
            >{t('search.correctionInstead', { query: shown.correction.from })}</Link>
          </div>
        )}
        {visibleOffers.length > 0 && <div className={design.orderRow}>
          <span aria-hidden="true" className={design.count}>{t('search.foundCount', { count: visibleOffers.length })}</span>
          <SortControl align="end" sort={sort} direction={direction} busy={locationState.kind === 'requesting'} disabled={loading || locationState.kind === 'requesting'} onChoose={(criterion) => void chooseCriterion(criterion)} onReset={resetSort} />
        </div>}
        {loading && visibleOffers.length === 0 && <div className={design.orderRow} aria-hidden="true"><span className="sk" style={{width:140,height:14}} /><span className="sk" style={{width:130,height:20}} /></div>}
        {/* One persistent live region: the empty-state title and hint (search-empty-states) or the count line. */}
        <div role="status" aria-live="polite" aria-atomic="true" className={emptyKind ? undefined : loading || visibleOffers.length > 0 ? 'vh' : undefined}
          style={emptyKind ? { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center', padding: '24px 8px 0' } : undefined}>
          {emptyKind && shown ? (
            <>
              <h2 className="h3" style={{ margin: 0, overflowWrap: 'anywhere', textWrap: 'balance' }}>{t(`search.empty${emptyKind}Title`, { query: shown.query })}</h2>
              <p className="t c2" style={{ margin: 0, maxWidth: '34ch' }}>{t(`search.empty${emptyKind}Hint`)}</p>
            </>
          ) : (
            <p className="c">{feedback}</p>
          )}
        </div>
        {emptyKind && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', padding: '0 8px' }}>
            <button type="button" className="btn btn-p w" onClick={() => { input.current?.focus(); input.current?.select(); }}><Ic name="pencil" className="sm" />{t('search.editQuery')}</button>
            <Link href="/nearby" className="btn btn-o w" onClick={markNearbyIntent}><Ic name="pin" className="sm" />{t('search.seeNearby')}</Link>
          </div>
        )}
        {state.kind === 'error' && (
          <div className={design.errorNotice} role="alert">
            <div><SearchIcon name="alert" /><p>{t('search.error')}</p></div>
            {lastSearch.current && (
              <button type="button" className={design.noticeLink}
                onClick={() => lastSearch.current && void executeSearch(lastSearch.current.query, buyerLocation, lastSearch.current.sort, lastSearch.current.direction, lastSearch.current.productId, undefined, lastSearch.current.typed)}>
                <Ic name="refresh" className="sm" />{t('cabinet.retry')}
              </button>
            )}
          </div>
        )}
        {loading && visibleOffers.length === 0 && <><div style={{minHeight:18}} aria-hidden="true" /><SearchResultSkeletons /></>}
            {showsStraightDistance && <span className={design.count} id="search-distance-note">{t('offer.distanceStraightLineNote')}</span>}
        {visibleOffers.length > 0 && (
            <ul aria-label={t('search.offers')} aria-describedby={showsStraightDistance ? 'search-distance-note' : undefined} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {visibleOffers.map((offer) => {
              const entry = favourites.state.kind === 'ready' ? favourites.state.favourites.find(entry => entry.offerId === offer.id && entry.locationId === offer.location.id) : undefined;
              const active = Boolean(entry);
              const pending = favourites.pendingId !== null && (favourites.pendingId === offer.id || favourites.pendingId === entry?.id);
                return <li key={offer.id}><SearchResultCard offer={offer} distanceBasis={shown?.distanceBasis} heart={<button type="button" className={design.heart} data-testid="favourite-heart" data-error={favourites.error && favouriteTargetId === offer.id || undefined} aria-label={active ? t('fav.remove') : t('fav.save')} aria-pressed={active} aria-busy={pending} disabled={!favourites.available || favourites.pendingId !== null} onClick={event => { setFavouriteTargetId(offer.id); favourites.toggleOffer(event, { offerId: offer.id, locationId: offer.location.id }); }}><SearchIcon name="heart" filled={active} /></button>} /></li>;
            })}
          </ul>
        )}
        {favourites.error && <p role="alert">{t('fav.writeError')}</p>}
        {favourites.unavailable && <p role="status">{t('fav.unavailable')}</p>}
        {favourites.state.kind === 'error' && <div role="alert"><p>{t('fav.loadError')}</p><button type="button" onClick={() => void favourites.reload()}>{t('cabinet.retry')}</button></div>}
      </main>
    </BuyerScreen>
  );
}

