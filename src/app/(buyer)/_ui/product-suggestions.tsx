'use client';

import { useEffect, useState } from 'react';
import { SearchIcon } from './SearchIcon';
import home from './search-home.module.css';
import menuStyles from './product-suggestions.module.css';

// S15B-3 + B-FUZZY-SUGGEST: buyer-side catalog suggestions backed by `GET /api/catalog/suggestions` (ranking, word forms,
// RU/KK fuzzy matching and top-5 limit live on the server). AbortController cancels stale requests on every edit/blur/unmount;
// network / 429 / 503 failures silently clear the list without blocking manual search submit.

export type SuggestedProduct = { id: string; name: string };

export function useProductSuggestions(query: string, locale: 'ru' | 'kk', active: boolean): SuggestedProduct[] {
  const [suggestions, setSuggestions] = useState<SuggestedProduct[]>([]);
  const text = query.trim();
  useEffect(() => {
    if (!active || text.length < 2) {
      const timer = window.setTimeout(() => setSuggestions([]), 0);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/catalog/suggestions?${new URLSearchParams({ q: text, locale })}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) return [];
          const body = (await response.json()) as { suggestions?: SuggestedProduct[] };
          return Array.isArray(body.suggestions) ? body.suggestions : [];
        })
        .then((found) => {
          if (!controller.signal.aborted) setSuggestions(found);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSuggestions([]);
        });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [text, locale, active]);
  return suggestions;
}

// D6 / B02.ST02: the typed part of a suggested name in bold (first case-insensitive occurrence); otherwise the plain name
// (so fuzzy typo suggestions display the clean catalog name without false highlighting).
function MarkedName({ name, query }: { name: string; query: string }) {
  const typed = query.trim();
  const at = typed ? name.toLocaleLowerCase().indexOf(typed.toLocaleLowerCase()) : -1;
  if (at < 0) return <>{name}</>;
  return <>{name.slice(0, at)}<b>{name.slice(at, at + typed.length)}</b>{name.slice(at + typed.length)}</>;
}

// aria-activedescendant leaves focus in the input. Scroll only the list, never the surrounding form.
export function revealSuggestion(option: HTMLLIElement | null) {
  const list = option?.parentElement;
  if (!option || !list) return;
  const bounds = list.getBoundingClientRect();
  const row = option.getBoundingClientRect();
  if (row.top < bounds.top || row.height > list.clientHeight) list.scrollTop += row.top - bounds.top - list.clientTop;
  else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom + list.clientTop;
}

export function ProductSuggestionList({ id, label, suggestions, activeIndex, onChoose, variant = 'menu', query = '' }: {
  id: string;
  label: string;
  suggestions: SuggestedProduct[];
  activeIndex: number;
  onChoose: (suggestion: SuggestedProduct) => void;
  // D6: `rows` — the Search Home / Welcome list under the field; `menu` — the floating list of started Search.
  variant?: 'menu' | 'rows';
  query?: string;
}) {
  if (variant === 'rows') {
    return (
      <ul id={id} role="listbox" aria-label={label} className={home.rows}>
        {suggestions.map((suggestion, index) => (
          <li key={suggestion.id} id={`${id}-option-${index}`} role="option" aria-selected={index === activeIndex} className={home.row}
            ref={index === activeIndex ? revealSuggestion : undefined}
            onMouseDown={(event) => { event.preventDefault(); onChoose(suggestion); }}>
            <SearchIcon name="search" /><span><MarkedName name={suggestion.name} query={query} /></span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul id={id} role="listbox" aria-label={label} className={menuStyles.menu}>
      {suggestions.map((suggestion, index) => (
        <li key={suggestion.id} id={`${id}-option-${index}`} role="option" aria-selected={index === activeIndex} className={menuStyles.menuItem}
          ref={index === activeIndex ? revealSuggestion : undefined}
          onMouseDown={(event) => { event.preventDefault(); onChoose(suggestion); }}>
          <SearchIcon name="search" /><span><MarkedName name={suggestion.name} query={query} /></span>
        </li>
      ))}
    </ul>
  );
}
