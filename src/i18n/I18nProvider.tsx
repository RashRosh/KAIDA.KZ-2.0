'use client';

import { createContext, use, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { LOCALE_COOKIE, type Locale } from './config';
import { loadDictionary, preloadPageDictionaries, translate, type Surface } from './dictionaries';
import type { BuyerKey } from './keys';

preloadPageDictionaries();

export type Translate<K extends string> = (key: K, values?: Record<string, string | number>) => string;

type I18nValue = {
  locale: Locale;
  // O-PERF-I18N, PO D-1 = A: the other language is downloaded on the switch; the texts change in place once it is here.
  // Resolves `false` (language and cookie unchanged) when the download fails — another press tries again.
  setLocale: (locale: Locale) => Promise<boolean>;
  t: Translate<BuyerKey>;
};

type SurfaceRegistry = { add: (surface: Surface) => () => void };

const I18nContext = createContext<I18nValue | null>(null);
const SurfaceContext = createContext<SurfaceRegistry | null>(null);

export function I18nProvider({ initialLocale, children }: { initialLocale: Locale; children: React.ReactNode }) {
  const [locale, setLocaleState] = useState(initialLocale);
  const dictionary = use(loadDictionary('buyer', locale));
  // Surfaces mounted below (the Seller cabinet) whose dictionary must arrive together with the buyer one on a switch.
  const surfaces = useRef(new Map<Surface, number>());
  const request = useRef(0);
  const registry = useMemo<SurfaceRegistry>(() => ({
    add: (surface) => {
      surfaces.current.set(surface, (surfaces.current.get(surface) ?? 0) + 1);
      return () => {
        const count = (surfaces.current.get(surface) ?? 1) - 1;
        if (count > 0) surfaces.current.set(surface, count);
        else surfaces.current.delete(surface);
      };
    },
  }), []);
  const setLocale = useCallback(async (nextLocale: Locale) => {
    const current = ++request.current;
    try {
      await Promise.all([
        loadDictionary('buyer', nextLocale),
        ...[...surfaces.current.keys()].map((surface) => loadDictionary(surface, nextLocale)),
      ]);
    } catch {
      return false;
    }
    if (current !== request.current) return false;
    setLocaleState(nextLocale);
    document.documentElement.lang = nextLocale;
    document.cookie = `${LOCALE_COOKIE}=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax`;
    return true;
  }, []);
  const value = useMemo<I18nValue>(() => ({
    locale,
    setLocale,
    t: (key, values) => translate((name: BuyerKey) => dictionary[name], key, values),
  }), [locale, setLocale, dictionary]);

  return (
    <SurfaceContext.Provider value={registry}>
      <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
    </SurfaceContext.Provider>
  );
}

export function useI18n() {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}

// For an additional surface provider (SellerI18nProvider): while mounted, its dictionary is part of every switch.
export function useSurfaceRegistration(surface: Surface) {
  const registry = useContext(SurfaceContext);
  if (!registry) throw new Error('A surface dictionary must be used inside I18nProvider');
  useEffect(() => registry.add(surface), [registry, surface]);
}
