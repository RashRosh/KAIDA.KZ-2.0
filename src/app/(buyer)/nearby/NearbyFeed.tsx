'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { nearbyResponseSchema, type NearbyResponse } from '@/modules/discovery/contracts/discovery.contract';
import { buyerLocationSchema, type BuyerLocation } from '@/modules/search/contracts/buyer-location.contract';
import type { Locale } from '../../../i18n/config';
import { useI18n } from '../../../i18n/I18nProvider';
import { formatAmount } from '../../_components/format-amount';
import { watchSessionChanges } from '../../_components/session-change';
import { clearTestModeClientCaches } from '../../_components/test-mode-cache';
import {
  getTestModeAuthStatus,
  getTestModeGeneration,
  isTestModeAuthorized,
  markTestModeAuthorized,
  revalidateTestModeAccess,
  subscribeTestModeInvalidation,
  type TestModeInvalidationReason,
} from '../../_components/test-mode-guard';
import { priceBasisText } from '../../../modules/offers/price-unit/price-basis';
import { BuyerScreen, NEARBY_NAV_INTENT_KEY, formatDistance, markBuyerOfferOpened } from '../_ui/buyer-ui';
import { ConfirmationBadge, SearchResultCard } from '../_ui/SearchResultCard';
import { WholesaleLine } from '../_ui/WholesaleLine';
import { KaidaMark } from '../_ui/KaidaMark';
import { SearchIcon } from '../_ui/SearchIcon';
import { useFavourites } from '../_ui/use-favourites';
import { clearOfferDistance, displayedDistance, rememberOfferDistance } from '../_ui/offer-distance';
import design from '../_ui/search-results.module.css';
import styles from './nearby.module.css';

// UI-29-01: ephemeral session-only cache of the last successful Nearby response + scroll position.
// Strictly never stores raw buyer coordinates (latitude/longitude); expires after 10 minutes.
export const NEARBY_SESSION_CACHE_KEY = 'kaida:nearby-session-cache';
export const NEARBY_SESSION_TTL_MS = 10 * 60 * 1000;

export type NearbySessionCache = {
  v: 1;
  savedAt: number;
  locale: Locale;
  result: NearbyResponse;
  scrollTop: number;
};

export function readNearbySessionCache(locale: Locale, now = Date.now()): NearbySessionCache | null {
  try {
    const raw = window.sessionStorage.getItem(NEARBY_SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    if (record.v !== 1 || record.locale !== locale) return null;
    if (typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt)) return null;
    const age = now - record.savedAt;
    if (age < 0 || age > NEARBY_SESSION_TTL_MS) {
      window.sessionStorage.removeItem(NEARBY_SESSION_CACHE_KEY);
      return null;
    }
    const result = nearbyResponseSchema.safeParse(record.result);
    if (!result.success) return null;
    if (result.data.testMode === true) {
      clearNearbySessionCache();
      return null;
    }
    const scrollTop = typeof record.scrollTop === 'number' && Number.isFinite(record.scrollTop) && record.scrollTop >= 0
      ? record.scrollTop
      : 0;
    return { v: 1, savedAt: record.savedAt, locale, result: result.data, scrollTop };
  } catch {
    return null;
  }
}

export function writeNearbySessionCache(
  locale: Locale,
  result: NearbyResponse,
  scrollTop = 0,
  now = Date.now(),
): void {
  if (result.testMode === true) {
    clearNearbySessionCache();
    return;
  }
  try {
    const payload: NearbySessionCache = {
      v: 1,
      savedAt: now,
      locale,
      result,
      scrollTop: Number.isFinite(scrollTop) && scrollTop >= 0 ? scrollTop : 0,
    };
    window.sessionStorage.setItem(NEARBY_SESSION_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Session storage is optional.
  }
}

export function updateNearbySessionScroll(locale: Locale, scrollTop: number, now = Date.now()): void {
  const existing = readNearbySessionCache(locale, now);
  if (!existing) return;
  writeNearbySessionCache(locale, existing.result, scrollTop, existing.savedAt);
}

export function clearNearbySessionCache(): void {
  try {
    window.sessionStorage.removeItem(NEARBY_SESSION_CACHE_KEY);
  } catch {
    // Session storage is optional.
  }
}

type NearbyState =
  | { kind: 'initial' | 'locating' | 'loading' | 'geo_error' | 'request_error' }
  | { kind: 'success'; result: NearbyResponse };

function PinAimIllustration() {
  return (
    <svg viewBox="0 0 240 180" aria-hidden="true">
      <circle cx="120" cy="90" r="64" fill="var(--brand-soft)" />
      <circle cx="120" cy="90" r="42" fill="var(--brand-tint-2)" />
      <circle cx="120" cy="90" r="20" fill="var(--brand)" />
      <circle cx="120" cy="90" r="7" fill="var(--bg-sheet)" />
      <rect x="116" y="14" width="8" height="22" rx="4" fill="var(--brand-hover)" />
      <rect x="116" y="144" width="8" height="22" rx="4" fill="var(--brand-hover)" />
      <rect x="44" y="86" width="22" height="8" rx="4" fill="var(--brand-hover)" />
      <rect x="174" y="86" width="22" height="8" rx="4" fill="var(--brand-hover)" />
    </svg>
  );
}

function DeniedIllustration() {
  return (
    <svg viewBox="0 0 240 180" aria-hidden="true">
      <circle cx="120" cy="90" r="64" fill="var(--bg-tint)" />
      <circle cx="120" cy="90" r="42" fill="var(--brand-soft)" />
      <circle cx="120" cy="90" r="20" fill="var(--ctrl-border-visible)" fillOpacity="0.45" />
      <rect x="48" y="84" width="144" height="12" rx="6" transform="rotate(-35 120 90)" fill="var(--brand-hover)" />
    </svg>
  );
}

function EmptyIllustration() {
  return (
    <svg viewBox="0 0 240 180" aria-hidden="true">
      <path d="M120 150s-44-38-44-72a44 44 0 0 1 88 0c0 34-44 72-44 72z" fill="var(--brand-tint-2)" />
      <circle cx="120" cy="78" r="22" fill="var(--bg-sheet)" />
      <rect x="60" y="152" width="120" height="10" rx="5" fill="var(--bg-tint)" />
    </svg>
  );
}

const skeletonTiles = [
  [85, 55, 70],
  [75, 50, 65],
  [80, 60, 70],
  [90, 45, 60],
] as const;

function GridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <ul className={styles.grid} aria-hidden="true">
      {skeletonTiles.slice(0, count).map((widths, index) => (
        <li key={index} className={styles.tile} data-testid="nearby-skeleton">
          <div className={styles.thumb} />
          <span className={styles.sk} style={{ height: 16, width: `${widths[0]}%` }} />
          <span className={styles.sk} style={{ height: 20, width: `${widths[1]}%` }} />
          <span className={styles.sk} style={{ height: 14, width: `${widths[2]}%` }} />
        </li>
      ))}
    </ul>
  );
}

export function NearbyFeed({ initialTestMode = false }: { initialTestMode?: boolean } = {}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [state, setState] = useState<NearbyState>({ kind: 'initial' });
  const pending = useRef(false);
  const localeRef = useRef(locale);
  const lastLocation = useRef<BuyerLocation | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const favourites = useFavourites(null);
  const [favouriteTargetId, setFavouriteTargetId] = useState<string | null>(null);
  const testModeActiveRef = useRef(initialTestMode);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);

  useEffect(() => { localeRef.current = locale; }, [locale]);
  useEffect(() => {
    testModeActiveRef.current = initialTestMode || (state.kind === 'success' && state.result.testMode === true);
  }, [initialTestMode, state]);
  useEffect(() => {
    if (initialTestMode && getTestModeGeneration() === 0 && getTestModeAuthStatus() === 'unknown') {
      markTestModeAuthorized();
    }
    const genRef = generationRef;
    const abortRef = fetchAbortRef;
    return () => {
      genRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [initialTestMode]);

  const rememberScroll = useCallback(() => {
    if (testModeActiveRef.current) return;
    const scrollTop = mainRef.current?.scrollTop ?? window.scrollY ?? 0;
    updateNearbySessionScroll(localeRef.current, scrollTop);
  }, []);

  const loadNearby = useCallback(async (
    buyerLocation: BuyerLocation,
    gen = ++generationRef.current,
    authGen = getTestModeGeneration(),
  ) => {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
    setState({ kind: 'loading' });
    try {
      const response = await fetch(`/api/discovery/nearby?locale=${localeRef.current}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ buyerLocation }),
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted || gen !== generationRef.current || authGen !== getTestModeGeneration()) {
        return;
      }
      if (!response.ok) throw new Error('Nearby unavailable');
      const json: unknown = await response.json();
      if (controller.signal.aborted || gen !== generationRef.current || authGen !== getTestModeGeneration()) {
        return;
      }
      const result = nearbyResponseSchema.parse(json);
      if (result.testMode === true) {
        clearNearbySessionCache();
        if (!isTestModeAuthorized()) {
          lastLocation.current = null;
          setState({ kind: 'initial' });
          return;
        }
      } else if (initialTestMode) {
        clearNearbySessionCache();
      } else {
        writeNearbySessionCache(localeRef.current, result, 0);
      }
      lastLocation.current = buyerLocation;
      setState({ kind: 'success', result });
    } catch {
      if (controller.signal.aborted || gen !== generationRef.current || authGen !== getTestModeGeneration()) {
        return;
      }
      setState({ kind: 'request_error' });
    } finally {
      window.clearTimeout(timeoutId);
      if (gen === generationRef.current) {
        pending.current = false;
      }
    }
  }, [initialTestMode]);

  const requestNearby = useCallback(() => {
    if (pending.current) return;
    pending.current = true;
    clearOfferDistance();
    fetchAbortRef.current?.abort();
    const gen = ++generationRef.current;
    const authGen = getTestModeGeneration();

    if (lastLocation.current) {
      void loadNearby(lastLocation.current, gen, authGen);
      return;
    }

    if (!navigator.geolocation) {
      pending.current = false;
      setState({ kind: 'geo_error' });
      return;
    }

    setState({ kind: 'locating' });
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (gen !== generationRef.current || authGen !== getTestModeGeneration()) return;
        const parsed = buyerLocationSchema.safeParse({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        if (!parsed.success) {
          pending.current = false;
          setState({ kind: 'geo_error' });
          return;
        }
        void loadNearby(parsed.data, gen, authGen);
      },
      () => {
        if (gen !== generationRef.current || authGen !== getTestModeGeneration()) return;
        pending.current = false;
        setState({ kind: 'geo_error' });
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  }, [loadNearby]);

  const refreshNearby = useCallback(() => {
    clearNearbySessionCache();
    lastLocation.current = null;
    requestNearby();
  }, [requestNearby]);

  useEffect(() => {
    let autoStart = false;
    try {
      autoStart = window.sessionStorage.getItem(NEARBY_NAV_INTENT_KEY) === '1';
      if (autoStart) window.sessionStorage.removeItem(NEARBY_NAV_INTENT_KEY);
    } catch {
      autoStart = false;
    }

    if (initialTestMode) {
      clearNearbySessionCache();
      if (autoStart) {
        queueMicrotask(requestNearby);
      }
      return;
    }

    // UI-29-01: restore last successful Nearby list & scroll position within the current session without re-prompting geo.
    const cached = readNearbySessionCache(localeRef.current);
    if (cached && !autoStart) {
      queueMicrotask(() => {
        setState({ kind: 'success', result: cached.result });
        requestAnimationFrame(() => {
          if (mainRef.current && cached.scrollTop > 0) {
            mainRef.current.scrollTo(0, cached.scrollTop);
          }
        });
      });
      return;
    }

    if (autoStart) {
      if (cached) {
        queueMicrotask(() => {
          setState({ kind: 'success', result: cached.result });
          requestAnimationFrame(() => {
            if (mainRef.current && cached.scrollTop > 0) {
              mainRef.current.scrollTo(0, cached.scrollTop);
            }
          });
        });
      } else {
        queueMicrotask(requestNearby);
      }
    }
  }, [initialTestMode, requestNearby]);

  useEffect(() => {
    const handleInvalidation = (reason: TestModeInvalidationReason) => {
      generationRef.current += 1;
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      pending.current = false;
      clearTestModeClientCaches();
      if (testModeActiveRef.current || initialTestMode) {
        lastLocation.current = null;
        if (reason === 'revalidation_failed') {
          setState({ kind: 'request_error' });
        } else {
          setState({ kind: 'initial' });
          router.refresh();
        }
      }
    };
    const offGuard = subscribeTestModeInvalidation(handleInvalidation);
    const offSession = watchSessionChanges(() => {
      handleInvalidation('session_change');
    });
    return () => {
      offGuard();
      offSession();
    };
  }, [initialTestMode, router]);

  useEffect(() => {
    const onPageShow = () => {
      if (testModeActiveRef.current) void revalidateTestModeAccess();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && testModeActiveRef.current) {
        void revalidateTestModeAccess();
      }
    };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const busy = state.kind === 'locating' || state.kind === 'loading';
  const hasResults = state.kind === 'success' && state.result.offers.length > 0;
  const distanceBasis = state.kind === 'success' ? state.result.distanceBasis : undefined;

  const top = (
    <header className={styles.top}>
      <h1>{t('nearby.title')}</h1>
      {hasResults && (
        <button type="button" className={styles.refresh} disabled={busy} onClick={refreshNearby} aria-label={t('nearby.refresh')} title={t('nearby.refresh')}>
          <SearchIcon name="refresh" />
        </button>
      )}
    </header>
  );

  return (
    <BuyerScreen
      section="nearby"
      className={`${design.screen} ${styles.screen}`}
      top={top}
      overlay={favourites.modal}
    >
      <main
        ref={mainRef}
        className={`body ${styles.body} ${state.kind === 'initial' || state.kind === 'geo_error' ? styles.bodyStart : ''}`}
        aria-busy={busy || undefined}
        aria-label={t('nearby.area')}
      >
        {state.kind === 'initial' && (
          <>
            <div className={styles.empty}>
              <PinAimIllustration />
              <h2>{t('nearby.introTitle')}</h2>
              <p>{t('nearby.introText')}</p>
            </div>
            <div className={styles.choices}>
              <button type="button" className="btn btn-p lg w" onClick={requestNearby}>
                <SearchIcon name="aim" />{t('nearby.startLocation')}
              </button>
              <Link href="/" className={`${styles.link} ${styles.choicesLink}`}>{t('nearby.searchByName')}</Link>
            </div>
          </>
        )}

        {(state.kind === 'locating' || state.kind === 'loading') && (
          <>
            <div className={styles.notice} role="status">
              <span className={styles.spin} aria-hidden="true" />
              <span>{state.kind === 'locating' ? t('nearby.locating') : t('nearby.loading')}</span>
            </div>
            <GridSkeleton />
          </>
        )}

        {state.kind === 'geo_error' && (
          <>
            <div className={styles.empty}>
              <DeniedIllustration />
              <h2>{t('nearby.geoTitle')}</h2>
              <p>{t('nearby.geoText')}</p>
            </div>
            <div className={styles.choices}>
              <button type="button" className="btn btn-p lg w" onClick={requestNearby}>
                {t('nearby.tryAgain')}
              </button>
              <Link href="/" className={`${styles.link} ${styles.choicesLink}`}>{t('nearby.searchByName')}</Link>
            </div>
          </>
        )}

        {state.kind === 'request_error' && (
          <>
            <div className={styles.errNotice} role="alert">
              <div>
                <SearchIcon name="alert" />
                <p><b>{t('nearby.requestErrorTitle')}</b> {t('nearby.requestErrorText')}</p>
              </div>
              <button type="button" className={`btn btn-o ${styles.errButton}`} onClick={requestNearby}>
                <SearchIcon name="refresh" />{t('cabinet.retry')}
              </button>
            </div>
            <div className={styles.dimmed}>
              <GridSkeleton count={2} />
            </div>
          </>
        )}

        {state.kind === 'success' && state.result.offers.length === 0 && (
          <>
            <div className={styles.empty}>
              <EmptyIllustration />
              <h2>{t('nearby.emptyTitle')}</h2>
              <p>{t('nearby.emptyText')}</p>
            </div>
            <div style={{ marginTop: 8 }}>
              <Link href="/" className="btn btn-p lg w">{t('nearby.searchByName')}</Link>
            </div>
          </>
        )}

        {hasResults && (
          <>
            <p className="vh" role="status" aria-live="polite" aria-atomic="true">
              {t('nearby.found', { count: state.result.offers.length })}
            </p>
            {distanceBasis !== 'road' && <span className={styles.cap2} id="nearby-distance-note">{t('offer.distanceStraightLineNote')}</span>}
            {state.result.offers.length === 1 ? (
              // UI-29-03: single nearby result uses full-width search-row layout showing title, price, point, freshness, heart, and route.
              <ul className={styles.singleList} aria-label={t('nearby.offersTitle')} aria-describedby={distanceBasis !== 'road' ? 'nearby-distance-note' : undefined}>
                {state.result.offers.map((offer) => {
                  const entry = favourites.state.kind === 'ready'
                    ? favourites.state.favourites.find((f) => f.offerId === offer.id && f.locationId === offer.location.id)
                    : undefined;
                  const active = Boolean(entry);
                  const isPending = favourites.pendingId !== null && (favourites.pendingId === offer.id || favourites.pendingId === entry?.id);
                  return (
                    <li key={offer.id} data-testid="nearby-single-row">
                      <SearchResultCard
                        offer={offer}
                        distanceBasis={distanceBasis}
                        onOpen={rememberScroll}
                        heart={
                          <button
                            type="button"
                            className={design.heart}
                            data-testid="favourite-heart"
                            aria-label={active ? t('fav.remove') : t('fav.save')}
                            aria-pressed={active}
                            aria-busy={isPending || undefined}
                            data-error={(favourites.error && favouriteTargetId === offer.id) || undefined}
                            disabled={!favourites.available || favourites.pendingId !== null}
                            onClick={(event) => {
                              setFavouriteTargetId(offer.id);
                              favourites.toggleOffer(event, { offerId: offer.id, locationId: offer.location.id });
                            }}
                          >
                            <SearchIcon name="heart" filled={active} />
                          </button>
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className={styles.grid} aria-label={t('nearby.offersTitle')} aria-describedby={distanceBasis !== 'road' ? 'nearby-distance-note' : undefined}>
                {state.result.offers.map((offer) => {
                  const basis = offer.price ? priceBasisText(offer.price.unit, offer.pack) : null;
                  const distance = displayedDistance(offer, distanceBasis);
                  const distanceLabel = distance === undefined ? null : formatDistance(distance, t);
                  const active = favourites.state.kind === 'ready'
                    && favourites.state.favourites.some((f) => f.offerId === offer.id && f.locationId === offer.location.id);
                  return (
                    <li key={offer.id}>
                      <article className={`linkcard ${styles.tile}`} data-testid="nearby-tile" aria-labelledby={`nearby-${offer.id}`}>
                        <div className={styles.thumb}>
                          <KaidaMark />
                          {offer.coverPhotoId && (
                            // eslint-disable-next-line @next/next/no-img-element -- existing immutable public photo route
                            <img src={`/media/photos/${offer.coverPhotoId}/thumb`} alt="" loading="lazy" />
                          )}
                        </div>
                        <div className={styles.nm}>
                          <h3 className={styles.tt} id={`nearby-${offer.id}`} lang={offer.product.nameLocale}>
                            <Link
                              href={`/offers/${offer.id}`}
                              className="stretch"
                              onNavigate={() => {
                                rememberScroll();
                                markBuyerOfferOpened();
                                if (!testModeActiveRef.current) {
                                  rememberOfferDistance(offer, distanceBasis);
                                }
                              }}
                            >
                              {offer.product.name}
                            </Link>
                          </h3>
                          <button
                            type="button"
                            className={styles.heart}
                            data-testid="favourite-heart"
                            aria-label={active ? t('fav.remove') : t('fav.save')}
                            aria-pressed={active}
                            aria-busy={favourites.pendingId === offer.id || undefined}
                            data-error={(favourites.error && favouriteTargetId === offer.id) || undefined}
                            disabled={!favourites.available || favourites.pendingId !== null}
                            onClick={(event) => {
                              setFavouriteTargetId(offer.id);
                              favourites.toggleOffer(event, { offerId: offer.id, locationId: offer.location.id });
                            }}
                          >
                            <SearchIcon name="heart" filled={active} />
                          </button>
                        </div>
                        {offer.price && (
                          <p className={styles.price}>
                            <span className={styles.priceAmount}>{formatAmount(offer.price.amount)}&nbsp;₸</span>
                            {basis && <>{' '}<small>{basis}</small></>}
                          </p>
                        )}
                        <WholesaleLine offer={offer} />
                        <ConfirmationBadge offer={offer} className={styles.fresh} />
                        <p className={styles.point}>{offer.location.name}</p>
                        {distanceLabel !== null && (offer.routeAvailable ? (
                          <a
                            className={`${styles.cap2} ${styles.distanceLink}`}
                            href={`/api/offers/${offer.id}/route`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`${t('offer.routeTo', { place: offer.location.name })} · ${distanceLabel}`}
                          >
                            <SearchIcon name="route" />
                            <span>{distanceLabel}</span>
                          </a>
                        ) : <span className={`${styles.cap2} ${styles.distanceText}`}>{distanceLabel}</span>)}
                      </article>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </main>
    </BuyerScreen>
  );
}
