'use client';

import { useSyncExternalStore } from 'react';

export type SearchViewMode = 'grid' | 'compare';

export const SEARCH_VIEW_MODE_STORAGE_KEY = 'astap:search-view-mode';

const listeners = new Set<() => void>();
let fallbackMode: SearchViewMode = 'grid';

export function parseSearchViewMode(raw: string | null | undefined): SearchViewMode {
  return raw === 'compare' ? 'compare' : 'grid';
}

export function readSearchViewMode(): SearchViewMode {
  if (typeof window === 'undefined') return 'grid';
  try {
    return parseSearchViewMode(window.sessionStorage.getItem(SEARCH_VIEW_MODE_STORAGE_KEY));
  } catch {
    return fallbackMode;
  }
}

export function writeSearchViewMode(mode: SearchViewMode): void {
  fallbackMode = mode;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(SEARCH_VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Restricted storage: keep in-memory fallback without throwing.
    }
  }
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  if (typeof window !== 'undefined') {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === SEARCH_VIEW_MODE_STORAGE_KEY) notify();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(notify);
      window.removeEventListener('storage', onStorage);
    };
  }
  return () => {
    listeners.delete(notify);
  };
}

// SSR-safe session persistence: server and initial hydration always default to 'grid'.
export function useSearchViewMode(): readonly [SearchViewMode, (mode: SearchViewMode) => void] {
  const mode = useSyncExternalStore<SearchViewMode>(subscribe, readSearchViewMode, () => 'grid');
  return [mode, writeSearchViewMode] as const;
}
