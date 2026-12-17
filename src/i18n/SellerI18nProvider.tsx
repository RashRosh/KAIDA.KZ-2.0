'use client';

import { createContext, use, useContext, useMemo } from 'react';
import { loadDictionary, translate } from './dictionaries';
import { useI18n, useSurfaceRegistration, type Translate } from './I18nProvider';
import type { BuyerKey, MessageKey, SellerKey } from './keys';

// O-PERF-I18N (step 3.3): mounted by src/app/seller/layout.tsx only. Adds the Seller-only texts of the current language
// to the buyer ones; buyer pages never load this dictionary. Same `locale` / `setLocale` as useI18n().
type SellerI18nValue = Omit<ReturnType<typeof useI18n>, 't'> & { t: Translate<MessageKey> };

const SellerI18nContext = createContext<SellerI18nValue | null>(null);

export function SellerI18nProvider({ children }: { children: React.ReactNode }) {
  const buyer = useI18n();
  useSurfaceRegistration('seller');
  const seller = use(loadDictionary('seller', buyer.locale));
  const value = useMemo<SellerI18nValue>(() => ({
    locale: buyer.locale,
    setLocale: buyer.setLocale,
    t: (key, values) => translate(
      (name: MessageKey) => (name in seller ? seller[name as SellerKey] : buyer.t(name as BuyerKey)),
      key,
      values,
    ),
  }), [buyer, seller]);

  return <SellerI18nContext.Provider value={value}>{children}</SellerI18nContext.Provider>;
}

export function useSellerI18n() {
  const value = useContext(SellerI18nContext);
  if (!value) throw new Error('useSellerI18n must be used inside SellerI18nProvider');
  return value;
}
