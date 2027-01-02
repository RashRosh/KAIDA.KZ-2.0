'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import type { Locale } from '../../../i18n/config';
import type { SearchOffer } from '../../../modules/search/contracts/search.contract';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import { actualityText } from '../../_components/actuality-text';
import { pluralForm } from '../../../i18n/format';
import type { BuyerKey } from '../../../i18n/keys';
import { formatDistance, markBuyerOfferOpened } from './buyer-ui';
import type { DistanceBasis } from '@/modules/geo/distance-basis';
import { displayedDistance, rememberOfferDistance } from './offer-distance';
import { formatAmount } from '../../_components/format-amount';
import { priceBasisText } from '../../../modules/offers/price-unit/price-basis';
import { SearchIcon } from './SearchIcon';
import { WholesaleLine } from './WholesaleLine';
import styles from './search-results.module.css';

type Translator = ReturnType<typeof useI18n>['t'];

export const CONFIRMED_24H_MS = 24 * 60 * 60 * 1000;

/**
 * Pure filter predicate for «Подтв. 24 ч»: true iff offer has a valid real `lastConfirmedAt`
 * timestamp strictly less than 24 hours old (23h59m passes; 24h00m+ and unknown timestamps fail).
 */
export function isConfirmedWithin24h(
  offer: Pick<SearchOffer, 'lastConfirmedAt'>,
  nowMs: number,
): boolean {
  if (!offer.lastConfirmedAt) return false;
  const parsedMs = Date.parse(offer.lastConfirmedAt);
  if (!Number.isFinite(parsedMs)) return false;
  const elapsedMs = nowMs - parsedMs;
  return elapsedMs >= 0 && elapsedMs < CONFIRMED_24H_MS;
}

export type OfferAvailabilityState = 'available' | 'check' | null;

/**
 * Real buyer availability state from offer actuality (active public offers only):
 * - fresh (<48h, !ageing) -> 'available' («В наличии»)
 * - ageing (48h..168h, ageing=true) -> 'check' («Уточнить наличие»)
 * Never fabricates «Мало» or «Нет» where backend has no stock levels.
 */
export function resolveOfferAvailabilityState(
  offer: Pick<SearchOffer, 'actuality'>,
): OfferAvailabilityState {
  if (!offer.actuality) return null;
  return offer.actuality.ageing ? 'check' : 'available';
}

export function resolveConfirmationDisplay(
  offer: Pick<SearchOffer, 'actuality' | 'lastConfirmedAt'>,
  now: number | null,
  locale: Locale,
  t: Translator,
  detailed: boolean,
  compact = false,
): { text: string; ariaLabel?: string; tier: number } | null {
  const parsedMs = offer.lastConfirmedAt ? Date.parse(offer.lastConfirmedAt) : Number.NaN;
  const hasValidTimestamp = Number.isFinite(parsedMs) && now !== null;

  if (!hasValidTimestamp && !offer.actuality) {
    return null;
  }

  let shortWhen: string;
  let relativeWhen: string;
  let ariaWhen: string;
  let tier: number;

  if (hasValidTimestamp) {
    const minutes = Math.max(1, Math.floor((now - parsedMs) / 60_000));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (minutes < 60) {
      shortWhen = `${minutes} мин`;
      relativeWhen = t('actuality.agoMinutes', { count: minutes });
    } else if (hours < 24) {
      shortWhen = `${hours} ${locale === 'ru' ? 'ч' : 'сағ'}`;
      relativeWhen = t('actuality.agoHours', { count: hours });
    } else {
      const daysLabel = t(`actuality.days.${pluralForm(days)}` as BuyerKey, { count: days });
      shortWhen = daysLabel;
      relativeWhen = t('actuality.agoDays', { days: daysLabel });
    }
    ariaWhen = relativeWhen;
    tier = hours < 3 ? 1 : days === 0 ? 2 : days < 3 ? 3 : days < 7 ? 4 : 5;
  } else {
    const days = offer.actuality!.days;
    const rawDay = actualityText(days, t);
    shortWhen = rawDay;
    ariaWhen = rawDay;
    relativeWhen = days <= 1
      ? rawDay.toLocaleLowerCase(locale)
      : t('actuality.agoDays', { days: rawDay });
    tier = days === 0 ? 2 : days < 3 ? 3 : days < 7 ? 4 : 5;
  }

  const text = detailed
    ? t('actuality.confirmedDetail', { when: relativeWhen })
    : compact
      ? shortWhen
      : t('actuality.confirmedShort', { when: relativeWhen });

  return {
    text,
    ariaLabel: detailed ? undefined : t('actuality.label', { when: ariaWhen }),
    tier,
  };
}

// Explicit seller-confirmed freshness badge from real per-offer+point lastConfirmedAt.
// Never turns an unknown date into «0 ч».
export function ConfirmationBadge({ offer, className = styles.confirmation, detailed = false, compact = false }: {
  offer: SearchOffer & { previewPendingConfirmation?: boolean };
  className?: string;
  detailed?: boolean;
  compact?: boolean;
}) {
  const { locale, t } = useI18n();
  const pending = offer.previewPendingConfirmation === true;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (pending) return;
    const update = () => setNow(Date.now());
    const first = window.setTimeout(update, 0);
    const timer = window.setInterval(update, 60_000);
    const visible = () => { if (document.visibilityState === 'visible') update(); };
    document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [pending]);
  if (pending) {
    return (
      <span className={className} style={{ background: 'var(--bg-tint)', color: 'var(--ink-2)', maxWidth: '100%', overflowWrap: 'anywhere' }}>
        {t('actuality.afterPublication')}
      </span>
    );
  }
  const resolved = resolveConfirmationDisplay(offer, now, locale, t, detailed, compact);
  if (!resolved) return null;
  return (
    <span
      className={className}
      data-tier={resolved.tier}
      aria-label={resolved.ariaLabel}
      title={compact ? resolved.ariaLabel : undefined}
    >
      <SearchIcon name="clock" />
      <span>{resolved.text}</span>
    </span>
  );
}

export type CardMenuPlacement = {
  hAlign: 'left' | 'right';
  vAlign: 'down' | 'up';
};

/**
 * Pure placement solver for the card «...» popup:
 * - Left column card opens inward to the right (`hAlign: 'left'`).
 * - Right column card opens inward to the left (`hAlign: 'right'`).
 * - Flips upward (`vAlign: 'up'`) when opening downward would clip against bottom nav or viewport/container bottom.
 */
export function computeCardMenuPlacement(metrics: {
  cardLeft: number;
  cardRight: number;
  triggerTop: number;
  triggerBottom: number;
  viewportWidth: number;
  viewportHeight: number;
  containerBottom: number;
  bottomReserve: number;
  topReserve: number;
  menuWidth: number;
  menuHeight: number;
}): CardMenuPlacement {
  const cardCenter = (metrics.cardLeft + metrics.cardRight) / 2;
  let hAlign: 'left' | 'right' = cardCenter < metrics.viewportWidth / 2 ? 'left' : 'right';

  if (hAlign === 'left' && metrics.cardLeft + 8 + metrics.menuWidth > metrics.viewportWidth - 8) {
    hAlign = 'right';
  } else if (hAlign === 'right' && metrics.cardRight - 8 - metrics.menuWidth < 8) {
    hAlign = 'left';
  }

  const effectiveBottom = Math.min(metrics.viewportHeight - metrics.bottomReserve, metrics.containerBottom - 8);
  const fitsDown = metrics.triggerBottom + 6 + metrics.menuHeight <= effectiveBottom;
  const fitsUp = metrics.triggerTop - 6 - metrics.menuHeight >= metrics.topReserve;
  const vAlign: 'down' | 'up' = !fitsDown && fitsUp ? 'up' : 'down';

  return { hAlign, vAlign };
}

export type CardMenuActionProps = {
  isSaved: boolean;
  saveDisabled?: boolean;
  onToggleSave?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onShare?: (offer: SearchOffer) => void;
  reporting?: boolean;
  open?: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
};

function CardActionMenu({
  offer,
  cardRef,
  isSaved,
  saveDisabled = false,
  onToggleSave,
  onShare,
  reporting = false,
  open: controlledOpen,
  onOpenChange,
}: {
  offer: SearchOffer;
  cardRef: React.RefObject<HTMLElement | null>;
} & CardMenuActionProps) {
  const { t } = useI18n();
  const router = useRouter();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = useCallback((next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setUncontrolledOpen(next);
  }, [onOpenChange]);

  const [placement, setPlacement] = useState<CardMenuPlacement>({ hAlign: 'right', vAlign: 'down' });
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const closeAndFocusTrigger = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => {
      // Do not steal focus if an action (e.g. guest Save -> AuthModal or manual Share dialog) opened a dialog.
      if (document.querySelector('dialog[open], [role="dialog"]:not(dialog)')) return;
      triggerRef.current?.focus({ preventScroll: true });
    });
  }, [setOpen]);

  const measurePlacement = useCallback(() => {
    const cardEl = cardRef.current;
    const triggerEl = triggerRef.current;
    if (!cardEl || !triggerEl) return;

    const cardRect = cardEl.getBoundingClientRect();
    const triggerRect = triggerEl.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const scrollParent = cardEl.closest('main.body');
    const containerBottom = scrollParent ? scrollParent.getBoundingClientRect().bottom : viewportHeight;
    const bottomReserve = viewportWidth < 1024 ? 76 : 16;
    const topReserve = viewportWidth < 1024 ? 72 : 76;
    const menuEl = menuRef.current;
    const itemCount = (onToggleSave ? 1 : 0) + (onShare ? 1 : 0) + (reporting ? 1 : 0);
    const menuWidth = menuEl ? Math.max(196, menuEl.offsetWidth) : 204;
    const menuHeight = menuEl ? Math.max(itemCount * 46 + 10, menuEl.offsetHeight) : itemCount * 46 + 10;

    setPlacement(
      computeCardMenuPlacement({
        cardLeft: cardRect.left,
        cardRight: cardRect.right,
        triggerTop: triggerRect.top,
        triggerBottom: triggerRect.bottom,
        viewportWidth,
        viewportHeight,
        containerBottom,
        bottomReserve,
        topReserve,
        menuWidth,
        menuHeight,
      }),
    );
  }, [cardRef, onShare, onToggleSave, reporting]);

  useLayoutEffect(() => {
    if (!open) return;
    measurePlacement();
  }, [open, measurePlacement]);

  useEffect(() => {
    if (!open) return;
    const firstItem = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)');
    firstItem?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeAndFocusTrigger();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
        if (items.length === 0) return;
        event.preventDefault();
        const activeIndex = items.indexOf(document.activeElement as HTMLElement);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const nextIndex = activeIndex < 0 ? 0 : (activeIndex + delta + items.length) % items.length;
        items[nextIndex]?.focus({ preventScroll: true });
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      // Clicking another card's menu trigger switches directly without stealing focus back here.
      if (target.closest('[data-testid="card-menu-trigger"]')) {
        setOpen(false);
        return;
      }
      setOpen(false);
      if (!target.closest('a, button, input, select, textarea, [tabindex]')) {
        requestAnimationFrame(() => {
          triggerRef.current?.focus({ preventScroll: true });
        });
      }
    };

    const onViewportChange = () => measurePlacement();
    const scrollParent = cardRef.current?.closest('main.body');

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    scrollParent?.addEventListener('scroll', onViewportChange, { passive: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
      scrollParent?.removeEventListener('scroll', onViewportChange);
    };
  }, [open, closeAndFocusTrigger, measurePlacement, setOpen, cardRef]);

  const hasAnyAction = Boolean(onToggleSave || onShare || reporting);
  if (!hasAnyAction) return null;

  return (
    <div className={styles.menuAnchor}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.menuTrigger}
        data-testid="card-menu-trigger"
        aria-label={t('card.menuOpen', { name: offer.product.name })}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          if (open) {
            closeAndFocusTrigger();
          } else {
            setOpen(true);
          }
        }}
      >
        <SearchIcon name="more" size={20} />
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={t('card.menuLabel')}
          data-testid="card-action-menu"
          data-halign={placement.hAlign}
          data-valign={placement.vAlign}
          className={styles.cardMenu}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {onToggleSave && (
            <button
              type="button"
              role="menuitem"
              className={styles.cardMenuItem}
              data-testid="card-menu-save"
              disabled={saveDisabled}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                event.preventDefault();
                onToggleSave(event);
                closeAndFocusTrigger();
              }}
            >
              <SearchIcon name="heart" filled={isSaved} size={18} />
              <span>{t(isSaved ? 'card.menuSavedRemove' : 'card.menuSave')}</span>
            </button>
          )}
          {onShare && (
            <button
              type="button"
              role="menuitem"
              className={styles.cardMenuItem}
              data-testid="card-menu-share"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                event.preventDefault();
                onShare(offer);
                closeAndFocusTrigger();
              }}
            >
              <SearchIcon name="share" size={18} />
              <span>{t('card.menuShare')}</span>
            </button>
          )}
          {reporting && (
            <button
              type="button"
              role="menuitem"
              className={styles.cardMenuItem}
              data-testid="card-menu-report"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                event.preventDefault();
                setOpen(false);
                markBuyerOfferOpened();
                router.push(`/offers/${offer.id}?report=1`);
              }}
            >
              <SearchIcon name="flag" size={18} />
              <span>{t('card.menuReport')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function SearchResultCard({
  offer,
  heart,
  distanceBasis,
  detailHref,
  onOpen,
  menu,
}: {
  offer: SearchOffer;
  heart: React.ReactNode;
  distanceBasis?: DistanceBasis;
  detailHref?: string;
  onOpen?: () => void;
  menu?: CardMenuActionProps;
}) {
  const { t } = useI18n();
  const cardRef = useRef<HTMLElement>(null);
  const distance = displayedDistance(offer, distanceBasis);
  const basis = offer.price ? priceBasisText(offer.price.unit, offer.pack) : null;
  const availability = resolveOfferAvailabilityState(offer);
  // B-MARKET-TEXT D-3 = B: a compact card names the market only (never pavilion, row, stall or landmark), and not twice
  // when the point's own name already says it.
  const marketName = offer.location.market?.marketName ?? null;
  const showMarket = marketName !== null && !offer.location.name.toLocaleLowerCase().includes(marketName.toLocaleLowerCase());
  const placeTitle = [offer.location.addressText, offer.seller.displayName].filter(Boolean).join(' · ');

  return (
    <article
      ref={cardRef}
      className={`linkcard ${styles.resultCard}`}
      data-menu-open={menu?.open ? 'true' : undefined}
      aria-labelledby={`offer-${offer.id}`}
    >
      <div className={styles.cardMain}>
        <div className={styles.photo}>
          <span className="ic i-logo" aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element -- existing immutable public photo route */}
          {offer.coverPhotoId && <img src={photoUrl(offer.coverPhotoId, 'thumb')} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}
          {heart}
        </div>
        <div className={styles.cardText}>
          <div className={styles.cardPricing}>
            {offer.price && <div className={styles.price}><b className="pr">{formatAmount(offer.price.amount)} ₸</b>{basis && <> <span>{basis}</span></>}</div>}
            <WholesaleLine offer={offer} />
          </div>
          <h3 id={`offer-${offer.id}`} lang={offer.product.nameLocale}>
            <Link
              href={detailHref ?? `/offers/${offer.id}`}
              className="stretch"
              onNavigate={() => {
                markBuyerOfferOpened();
                rememberOfferDistance(offer, distanceBasis);
                onOpen?.();
              }}
            >
              {offer.product.name}
            </Link>
          </h3>
          <div className={styles.cardMeta}>
            <p className={styles.point} data-testid="card-point">
              {offer.location.name}
              {showMarket && <span className={styles.pointMarket} data-testid="card-market"> · {marketName}</span>}
            </p>
            {placeTitle && (
              <p className={styles.address} data-testid="card-place" title={placeTitle}>
                {offer.location.addressText}
                <span>{offer.location.addressText && offer.seller.displayName ? ' · ' : ''}{offer.seller.displayName}</span>
              </p>
            )}
            {distance !== undefined && (
              <p className={styles.distanceLine} data-testid="card-distance">
                <SearchIcon name="pin" size={13} />
                <span>{formatDistance(distance, t)}</span>
              </p>
            )}
          </div>
          <div className={styles.cardFooterBlock}>
            <div className={styles.cardStatusRow}>
              <div className={styles.cardStatusStack}>
                {availability && (
                  <span
                    className={styles.availabilityBadge}
                    data-testid="card-availability"
                    data-state={availability}
                  >
                    {t(availability === 'check' ? 'offer.statusCheckAvailability' : 'offer.statusAvailable')}
                  </span>
                )}
              </div>
              {menu && <CardActionMenu offer={offer} cardRef={cardRef} {...menu} />}
            </div>
            <ConfirmationBadge offer={offer} className={styles.cardConfirmation} />
          </div>
        </div>
      </div>
    </article>
  );
}

export function SearchResultSkeletons() {
  return (
    <div className={styles.offerGrid} aria-hidden="true">
      {[[90, 45, 75, 60], [85, 40, 70, 55], [92, 50, 65, 58], [80, 42, 72, 50]].map((widths, index) => (
        <div key={index} className={styles.resultCard} data-testid="search-skeleton" aria-hidden="true">
          <div className={styles.cardMain}>
            <div className={styles.photo} />
            <div className={styles.skeletonText}>
              {widths.map((width, i) => <span key={i} className="sk" style={{ width: `${width}%`, height: [20, 16, 13, 13][i] }} />)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
