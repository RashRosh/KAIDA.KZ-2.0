import type { Locale } from './config';
import type { BuyerKey, SellerKey } from './keys';

// O-PERF-I18N (step 3.3): every dictionary is its own lazily loaded chunk — one surface, one language — so a buyer page
// downloads only the buyer texts of its language, and the file stays in the browser cache across pages and visits.
// Server rendering resolves the same import, so the first HTML already carries the texts; hydration waits for the chunk.
export type Surface = 'buyer' | 'seller';
export type Dictionary<S extends Surface> = Readonly<Record<S extends 'buyer' ? BuyerKey : SellerKey, string>>;

const loaders: { [S in Surface]: Record<Locale, () => Promise<Dictionary<S>>> } = {
  buyer: {
    ru: () => import('./dictionaries/buyer.ru').then((module) => module.buyerRu),
    kk: () => import('./dictionaries/buyer.kk').then((module) => module.buyerKk),
  },
  seller: {
    ru: () => import('./dictionaries/seller.ru').then((module) => module.sellerRu),
    kk: () => import('./dictionaries/seller.kk').then((module) => module.sellerKk),
  },
};

// The status fields are the ones React's `use` reads: a loaded dictionary is returned synchronously, without suspending.
type TrackedPromise<T> = Promise<T> & { status?: 'pending' | 'fulfilled' | 'rejected'; value?: T; reason?: unknown };

const cache = new Map<string, TrackedPromise<Dictionary<Surface>>>();

export function loadDictionary<S extends Surface>(surface: S, locale: Locale): Promise<Dictionary<S>> {
  const id = `${surface}:${locale}`;
  const cached = cache.get(id);
  if (cached) return cached as Promise<Dictionary<S>>;
  const promise: TrackedPromise<Dictionary<S>> = loaders[surface][locale]().then(
    (dictionary) => {
      promise.status = 'fulfilled';
      promise.value = dictionary;
      return dictionary;
    },
    (error: unknown) => {
      // A failed download (no network) is forgotten, so the next attempt fetches the file again.
      cache.delete(id);
      promise.status = 'rejected';
      promise.reason = error;
      throw error;
    },
  );
  promise.status = 'pending';
  cache.set(id, promise as TrackedPromise<Dictionary<Surface>>);
  return promise;
}

export function translate<K extends string>(
  lookup: (key: K) => string | undefined,
  key: K,
  values?: Record<string, string | number>,
): string {
  return Object.entries(values ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    lookup(key) ?? key,
  );
}
