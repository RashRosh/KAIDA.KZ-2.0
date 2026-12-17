import { buyerKk } from './dictionaries/buyer.kk';
import { buyerRu } from './dictionaries/buyer.ru';
import { sellerKk } from './dictionaries/seller.kk';
import { sellerRu } from './dictionaries/seller.ru';
import type { MessageKey } from './keys';

// O-PERF-I18N (step 3.3): the whole dictionary as one object, for the server (generateMetadata) and tests only. Client
// components never import this file — they read the per-language, per-surface chunks through I18nProvider /
// SellerI18nProvider (src/i18n/dictionaries.ts). The texts themselves live in src/i18n/dictionaries/*.
export type { MessageKey };

export const ru = { ...buyerRu, ...sellerRu } as const;

export const kk = { ...buyerKk, ...sellerKk } satisfies Record<MessageKey, string>;

export const messages = { ru, kk } as const;
