'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { priceBasisText } from '../../../modules/offers/price-unit/price-basis';
import {
  NATURAL_SORT_DIRECTION,
  type SearchOffer,
  type SearchSortDirection,
  type SearchSortMode,
} from '../../../modules/search/contracts/search.contract';
import { SearchIcon } from './SearchIcon';
import styles from './sort-popover.module.css';

// UI-28-01/02/03: honest sort popover with two-arrow sort icon, checkmark on active option, explicit direction words,
// preserved reverse directions, opaque menu surface, and «По сумме» when results contain mixed units.
type ExplicitSort = Exclude<SearchSortMode, 'relevance'>;

type SortOption = {
  sort: SearchSortMode;
  direction: SearchSortDirection;
};

const SORT_OPTIONS: readonly SortOption[] = [
  { sort: 'relevance', direction: NATURAL_SORT_DIRECTION.relevance },
  { sort: 'price', direction: 'asc' },
  { sort: 'price', direction: 'desc' },
  { sort: 'distance', direction: 'asc' },
  { sort: 'distance', direction: 'desc' },
  { sort: 'actuality', direction: 'desc' },
  { sort: 'actuality', direction: 'asc' },
];

export function hasMixedPriceUnits(offers: readonly SearchOffer[]): boolean {
  const units = new Set<string>();
  for (const offer of offers) {
    const basis = offer.price
      ? priceBasisText(offer.price.unit, offer.pack)
      : offer.wholesale?.unit ?? null;
    const normalized = basis?.trim().toLocaleLowerCase();
    if (normalized) {
      units.add(normalized);
      if (units.size >= 2) return true;
    }
  }
  return false;
}

// §05 unified buyer icon vocabulary via Track C SearchIcon (`sort`, `down`, `check`).

export function SortControl({
  sort,
  direction,
  busy,
  disabled,
  mixedUnits = false,
  onChoose,
  onReset,
  align = 'start',
}: {
  align?: 'start' | 'end';
  sort: SearchSortMode;
  direction: SearchSortDirection;
  // True while the browser geolocation requested by an explicit distance sort is pending.
  busy: boolean;
  // True while a search is in flight: controls stay focusable (aria-disabled) so keyboard users keep their place.
  disabled: boolean;
  // UI-28-03: when results mix units (e.g. кг + шт/упак), price sort is labeled «По сумме» / «Сомасы бойынша».
  mixedUnits?: boolean;
  // Explicit option selected in the list (criterion + target direction).
  onChoose: (criterion: SearchSortMode, direction?: SearchSortDirection) => void;
  // «По совпадению» chosen while an explicit sort is active: back to relevance without a direction.
  onReset: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [motion, setMotion] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const explicit = sort !== 'relevance';

  const close = useCallback((animate = true) => {
    setMotion(animate);
    setOpen(false);
    if (!animate) setMounted(false);
    trigger.current?.focus();
  }, []);

  // Keep the exiting layer inert; reopening cancels the old removal timer.
  useEffect(() => {
    if (open || !mounted) return;
    const timer = window.setTimeout(() => setMounted(false), 120);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  // Focus goes in once when the list opens (to the active item) and returns to the trigger when it closes.
  useEffect(() => {
    if (!open) return;
    (popover.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? popover.current?.querySelector<HTMLElement>('button'))?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      close(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) close();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, close]);

  const optionLabel = (optionSort: SearchSortMode, optionDirection: SearchSortDirection): string => {
    if (optionSort === 'relevance') return t('search.criterion.default');
    if (optionSort === 'price' && mixedUnits) {
      return t(`search.order.amount.${optionDirection}` as 'search.order.amount.asc');
    }
    return t(`search.order.${optionSort as ExplicitSort}.${optionDirection}` as 'search.order.price.asc');
  };

  const currentLabel = optionLabel(sort, direction);

  function select(option: SortOption, animate: boolean) {
    if (disabled) return;
    close(animate);
    if (option.sort === 'relevance') {
      if (explicit) onReset();
      return;
    }
    if (option.sort === sort && option.direction === direction) return;
    onChoose(option.sort, option.direction);
  }

  return (
    <div ref={root} className={styles.root} data-motion={motion} data-align={align}>
      <button
        ref={trigger}
        type="button"
        className={styles.trigger}
        aria-label={t('search.sortCurrent', { value: currentLabel })}
        aria-haspopup="true"
        aria-expanded={open}
        aria-busy={sort === 'distance' && busy ? true : undefined}
        onClick={(event) => {
          const animate = event.detail > 0;
          if (open) { close(animate); return; }
          setMotion(animate);
          setMounted(true);
          setOpen(true);
        }}
      >
        <SearchIcon name="sort" className={styles.icon} />
        <span className={styles.label}>{currentLabel}</span>
        <SearchIcon name="down" className={styles.chevron} size={18} />
      </button>
      {mounted && (
        <div
          ref={popover}
          role="group"
          aria-label={t('search.sortOrder')}
          aria-hidden={!open || undefined}
          inert={!open}
          data-state={open ? 'open' : 'closed'}
          className={styles.menu}
        >
          {SORT_OPTIONS.map((option) => {
            const active = option.sort === 'relevance'
              ? !explicit
              : option.sort === sort && option.direction === direction;
            const label = optionLabel(option.sort, option.direction);
            return (
              <button
                key={`${option.sort}-${option.direction}`}
                type="button"
                aria-pressed={active}
                aria-label={active ? label : t('search.sortApply', { order: label })}
                aria-busy={option.sort === 'distance' && busy ? true : undefined}
                aria-disabled={disabled || undefined}
                onClick={(event) => select(option, event.detail > 0)}
                className={styles.item}
              >
                <span>{label}</span>
                {active && <SearchIcon name="check" className={styles.check} size={18} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
