import { z } from 'zod';
import {
  NATURAL_SORT_DIRECTION,
  orderRequestFields,
  resolveSortDirection,
  searchProductIdSchema,
  searchQuerySchema,
  searchSortDirectionSchema,
  searchSortModeSchema,
  type SearchSortDirection,
  type SearchSortMode,
} from './contracts/search.contract';

// Stage 6C + Rev 3 (slice contracts §3.3–§3.6): the last Search of the current browser tab, kept in the tab-scoped
// `sessionStorage` only so the bottom-navigation «Поиск» can reopen it. It holds the query and the current Search
// preferences — the sort criterion and its direction — never a result payload, never buyer coordinates, never anything
// on the server. A missing, foreign or damaged value simply means «no last search».
export const LAST_SEARCH_STORAGE_KEY = 'kaida:last-search';
const FORMAT_VERSION = 2;

export type LastSearchState = {
  query: string;
  sort: SearchSortMode;
  direction: SearchSortDirection;
  // S15B-3: the selected catalog Product of the last Search, when it was a search by Product.
  productId?: string;
  // search-typo-suggestions: the buyer chose «search as typed» for this query; the correction is not applied again on restore.
  typed?: true;
};

// S15B-4b: `relevance` is stored without a direction; every other sort keeps its direction.
const orderIsConsistent = (value: { sort: SearchSortMode; direction?: SearchSortDirection }) => (value.sort === 'relevance') === (value.direction === undefined);

const storedSchema = z.object({
  v: z.literal(FORMAT_VERSION),
  query: searchQuerySchema,
  sort: searchSortModeSchema,
  direction: searchSortDirectionSchema.optional(),
}).strict().refine(orderIsConsistent);

// S15B-3: `v: 3` is `v: 2` plus the selected Product id; a Search without one is still written as `v: 2`.
const productSchema = z.object({
  v: z.literal(3),
  query: searchQuerySchema,
  sort: searchSortModeSchema,
  direction: searchSortDirectionSchema.optional(),
  productId: searchProductIdSchema,
}).strict().refine(orderIsConsistent);

// search-typo-suggestions: `v: 4` is `v: 2/3` plus `typed: true` («search as typed» was chosen for this query); written only
// while that mode is on, so every other Search is still written as `v: 2/3`.
const typedSchema = z.object({
  v: z.literal(4),
  query: searchQuerySchema,
  sort: searchSortModeSchema,
  direction: searchSortDirectionSchema.optional(),
  productId: searchProductIdSchema.optional(),
  typed: z.literal(true),
}).strict().refine(orderIsConsistent);

// Stage 5/6C values (`v: 1`: query, sort and a distance radius) degrade minimally: the query stays, the obsolete radius is
// discarded and the direction is the natural one of the stored sort. No migration framework.
const legacySchema = z.object({
  v: z.literal(1),
  query: searchQuerySchema,
  sort: z.enum(['actuality', 'distance']),
  radiusMeters: z.union([z.literal(1000), z.literal(3000), z.literal(5000), z.null()]),
}).strict();

export function parseLastSearchState(raw: string | null | undefined): LastSearchState | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    const current = storedSchema.safeParse(value);
    if (current.success) return { query: current.data.query, sort: current.data.sort, direction: resolveSortDirection(current.data.sort, current.data.direction) };
    const withProduct = productSchema.safeParse(value);
    if (withProduct.success) {
      return { query: withProduct.data.query, sort: withProduct.data.sort, direction: resolveSortDirection(withProduct.data.sort, withProduct.data.direction), productId: withProduct.data.productId };
    }
    const typed = typedSchema.safeParse(value);
    if (typed.success) {
      return {
        query: typed.data.query,
        sort: typed.data.sort,
        direction: resolveSortDirection(typed.data.sort, typed.data.direction),
        ...(typed.data.productId ? { productId: typed.data.productId } : {}),
        typed: true,
      };
    }
    const legacy = legacySchema.safeParse(value);
    if (legacy.success) {
      return { query: legacy.data.query, sort: legacy.data.sort, direction: NATURAL_SORT_DIRECTION[legacy.data.sort] };
    }
    return null;
  } catch {
    return null;
  }
}

// Only a deliberate, valid query is a Search state: an empty or blank query never creates one.
export function serializeLastSearchState(state: LastSearchState): string | null {
  const query = searchQuerySchema.safeParse(state.query);
  if (!query.success) return null;
  if (state.typed === true) {
    const productId = state.productId === undefined ? undefined : searchProductIdSchema.safeParse(state.productId);
    return JSON.stringify({ v: 4, query: query.data, ...orderRequestFields(state.sort, state.direction), ...(productId?.success ? { productId: productId.data } : {}), typed: true });
  }
  if (state.productId !== undefined) {
    const productId = searchProductIdSchema.safeParse(state.productId);
    if (productId.success) return JSON.stringify({ v: 3, query: query.data, ...orderRequestFields(state.sort, state.direction), productId: productId.data });
  }
  return JSON.stringify({ v: FORMAT_VERSION, query: query.data, ...orderRequestFields(state.sort, state.direction) });
}

// Without buyer coordinates a restored `distance` falls back to the default `relevance` (S15B-4b);
// `relevance`, `actuality` and `price` need no coordinates and keep their order. The geolocation is never requested on restore.
export function normalizeGeoDependentState(state: LastSearchState, hasCoordinates: boolean): LastSearchState {
  if (hasCoordinates || state.sort !== 'distance') return state;
  return { ...state, sort: 'relevance', direction: NATURAL_SORT_DIRECTION.relevance };
}

// The raw stored value, for subscribers that only need to react to a change of it (the navigation link).
export function readLastSearchRaw(): string | null {
  try {
    return window.sessionStorage.getItem(LAST_SEARCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readLastSearchState(): LastSearchState | null {
  return parseLastSearchState(readLastSearchRaw());
}

export function writeLastSearchState(state: LastSearchState): void {
  const serialized = serializeLastSearchState(state);
  if (serialized === null) return;
  try {
    window.sessionStorage.setItem(LAST_SEARCH_STORAGE_KEY, serialized);
  } catch {
    // No storage: «Поиск» opens the Search Home.
  }
}

export function clearLastSearchState(): void {
  try {
    window.sessionStorage.removeItem(LAST_SEARCH_STORAGE_KEY);
  } catch {
    // No storage: nothing to clear.
  }
}
