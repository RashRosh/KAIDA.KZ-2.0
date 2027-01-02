'use client';

import { clearLastSearchState } from '@/modules/search/last-search-state';
import { clearOfferDistance } from '../(buyer)/_ui/offer-distance';

// Keep key in sync with src/app/(buyer)/nearby/NearbyFeed.tsx without creating a circular import.
const NEARBY_SESSION_CACHE_KEY = 'kaida:nearby-session-cache';
const VISIT_SIGNAL_PREFIX = 'kaida:visit-signal:';

export function clearTestModeClientCaches(): void {
  clearLastSearchState();
  clearOfferDistance();
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(NEARBY_SESSION_CACHE_KEY);
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(VISIT_SIGNAL_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // sessionStorage is optional.
  }
}
