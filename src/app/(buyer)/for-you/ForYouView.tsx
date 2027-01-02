'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import {
  forYouResponseSchema,
  type ForYouResponse,
} from '@/modules/discovery/contracts/for-you.contract';
import {
  buyerLocationSchema,
  type BuyerLocation,
} from '@/modules/search/contracts/buyer-location.contract';
import { AuthModal } from '../../_components/AuthModal';
import { watchSessionChanges } from '../../_components/session-change';
import {
  getTestModeGeneration,
  isTestModeAuthorized,
  subscribeTestModeInvalidation,
} from '../../_components/test-mode-guard';
import { BuyerScreen, markNearbyIntent } from '../_ui/buyer-ui';
import { clearOfferDistance } from '../_ui/offer-distance';
import { SearchIcon } from '../_ui/SearchIcon';
import { SearchResultCard, SearchResultSkeletons } from '../_ui/SearchResultCard';
import design from '../_ui/search-results.module.css';
import { useFavourites } from '../_ui/use-favourites';
import styles from './for-you.module.css';

type FeedState =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'error' }
  | { kind: 'ready'; feed: ForYouResponse };

function FeedIllustration({ guest }: { guest: boolean }) {
  return guest ? (
    <svg viewBox="0 0 240 180" aria-hidden="true">
      <rect x="44" y="34" width="152" height="112" rx="18" fill="var(--brand-soft)" />
      <circle cx="120" cy="86" r="22" fill="var(--brand)" />
      <rect x="111" y="84" width="18" height="15" rx="3" fill="var(--bg-sheet)" />
      <path d="M114 84v-5a6 6 0 0 1 12 0v5" fill="none" stroke="var(--bg-sheet)" strokeWidth="3" />
    </svg>
  ) : (
    <svg viewBox="0 0 240 180" aria-hidden="true">
      <rect x="44" y="34" width="152" height="112" rx="18" fill="var(--brand-soft)" />
      <rect x="66" y="60" width="108" height="14" rx="7" fill="var(--brand)" fillOpacity="0.28" />
      <rect x="66" y="86" width="84" height="14" rx="7" fill="var(--brand)" fillOpacity="0.48" />
      <rect x="66" y="112" width="60" height="14" rx="7" fill="var(--brand-tint-2)" />
    </svg>
  );
}

export function ForYouView() {
  const { locale, t } = useI18n();
  const [state, setState] = useState<FeedState>({ kind: 'loading' });
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [geoActive, setGeoActive] = useState(false);
  const [geoLocating, setGeoLocating] = useState(false);
  const [geoDenied, setGeoDenied] = useState(false);
  const [unfollowPendingId, setUnfollowPendingId] = useState<string | null>(null);
  const [unfollowFailedId, setUnfollowFailedId] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [favouriteTargetId, setFavouriteTargetId] = useState<string | null>(null);

  const epoch = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const buyerLocationRef = useRef<BuyerLocation | null>(null);
  const selectedProductRef = useRef<string | null>(null);
  const authTriggerRef = useRef<HTMLElement | null>(null);
  const feedTestModeRef = useRef(false);

  useEffect(() => {
    feedTestModeRef.current = state.kind === 'ready' && state.feed.testMode === true;
  }, [state]);

  const favourites = useFavourites(null, state.kind === 'ready');

  const loadFeed = useCallback(async (
    productId: string | null = selectedProductRef.current,
    buyerLocation: BuyerLocation | null = buyerLocationRef.current,
  ) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const ticket = ++epoch.current;
    const authGen = getTestModeGeneration();
    clearOfferDistance();

    let next: FeedState;
    try {
      const response = buyerLocation
        ? await fetch(`/api/discovery/for-you?locale=${locale}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            buyerLocation,
            ...(productId ? { productId } : {}),
          }),
          cache: 'no-store',
          signal: controller.signal,
        })
        : await fetch(
          `/api/discovery/for-you?${new URLSearchParams({
            locale,
            ...(productId ? { productId } : {}),
          })}`,
          { cache: 'no-store', signal: controller.signal },
        );

      if (ticket !== epoch.current || controller.signal.aborted || authGen !== getTestModeGeneration()) return;
      if (response.status === 401) {
        buyerLocationRef.current = null;
        selectedProductRef.current = null;
        setGeoActive(false);
        setSelectedProductId(null);
        next = { kind: 'anonymous' };
      } else if (!response.ok) {
        next = { kind: 'error' };
      } else {
        const json: unknown = await response.json();
        if (ticket !== epoch.current || controller.signal.aborted || authGen !== getTestModeGeneration()) return;
        const feed = forYouResponseSchema.parse(json);
        if (feed.testMode === true && !isTestModeAuthorized()) {
          next = { kind: 'error' };
        } else {
          next = { kind: 'ready', feed };
        }
      }
    } catch {
      if (ticket !== epoch.current || controller.signal.aborted || authGen !== getTestModeGeneration()) return;
      next = { kind: 'error' };
    }
    if (ticket === epoch.current && authGen === getTestModeGeneration()) setState(next);
  }, [locale]);

  useEffect(() => {
    const lifetime = epoch;
    let active = true;
    const offGuard = subscribeTestModeInvalidation((reason) => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      epoch.current += 1;
      if (feedTestModeRef.current || reason === 'revoked' || reason === 'exit' || reason === 'revalidation_failed') {
        buyerLocationRef.current = null;
        selectedProductRef.current = null;
        setGeoActive(false);
        setGeoLocating(false);
        setSelectedProductId(null);
        setState({ kind: reason === 'revalidation_failed' ? 'error' : 'loading' });
      }
    });
    const off = watchSessionChanges((revalidate) => {
      controllerRef.current?.abort();
      epoch.current++;
      buyerLocationRef.current = null;
      selectedProductRef.current = null;
      setGeoActive(false);
      setGeoLocating(false);
      setGeoDenied(false);
      setSelectedProductId(null);
      setUnfollowPendingId(null);
      setUnfollowFailedId(null);
      setAuthOpen(false);
      setState({ kind: 'loading' });
      if (active && revalidate) void loadFeed(null, null);
    });
    void loadFeed(selectedProductRef.current, buyerLocationRef.current);
    return () => {
      active = false;
      lifetime.current++;
      controllerRef.current?.abort();
      offGuard();
      off();
    };
  }, [loadFeed]);

  const selectProduct = useCallback((productId: string | null) => {
    selectedProductRef.current = productId;
    setSelectedProductId(productId);
    setUnfollowFailedId(null);
    void loadFeed(productId, buyerLocationRef.current);
  }, [loadFeed]);

  const requestGeoSort = useCallback(() => {
    if (geoLocating) return;
    setGeoDenied(false);

    if (buyerLocationRef.current) {
      setGeoActive(true);
      void loadFeed(selectedProductRef.current, buyerLocationRef.current);
      return;
    }

    if (!navigator.geolocation) {
      setGeoDenied(true);
      return;
    }

    const ticket = epoch.current;
    const authGen = getTestModeGeneration();
    setGeoLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (ticket !== epoch.current || authGen !== getTestModeGeneration()) return;
        setGeoLocating(false);
        const parsed = buyerLocationSchema.safeParse({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        if (!parsed.success) {
          setGeoDenied(true);
          return;
        }
        buyerLocationRef.current = parsed.data;
        setGeoActive(true);
        void loadFeed(selectedProductRef.current, parsed.data);
      },
      () => {
        if (ticket !== epoch.current || authGen !== getTestModeGeneration()) return;
        setGeoLocating(false);
        setGeoDenied(true);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  }, [geoLocating, loadFeed]);

  const resetGeoSort = useCallback(() => {
    buyerLocationRef.current = null;
    setGeoActive(false);
    setGeoDenied(false);
    void loadFeed(selectedProductRef.current, null);
  }, [loadFeed]);

  const unfollowProduct = useCallback(async (productId: string) => {
    if (unfollowPendingId !== null) return;
    const ticket = ++epoch.current;
    setUnfollowPendingId(productId);
    setUnfollowFailedId(null);
    try {
      const response = await fetch(`/api/interests/${productId}`, { method: 'DELETE', cache: 'no-store' });
      if (ticket !== epoch.current) return;
      if (response.status === 401) {
        buyerLocationRef.current = null;
        selectedProductRef.current = null;
        setGeoActive(false);
        setSelectedProductId(null);
        setState({ kind: 'anonymous' });
        return;
      }
      if (!response.ok) throw new Error('Interest delete failed');
      const nextSelected = selectedProductRef.current === productId ? null : selectedProductRef.current;
      selectedProductRef.current = nextSelected;
      setSelectedProductId(nextSelected);
      await loadFeed(nextSelected, buyerLocationRef.current);
    } catch {
      if (ticket === epoch.current) setUnfollowFailedId(productId);
    } finally {
      if (ticket === epoch.current || ticket + 1 === epoch.current) setUnfollowPendingId(null);
    }
  }, [loadFeed, unfollowPendingId]);

  const feed = state.kind === 'ready' ? state.feed : null;
  const interests = feed?.interests ?? [];
  const offers = feed?.offers ?? [];
  const totalActiveOffers = interests.reduce((sum, item) => sum + item.activeOffersCount, 0);
  const showsStraightDistance = geoActive
    && feed?.distanceBasis !== 'road'
    && offers.some((offer) => offer.routeAvailable && offer.distanceMeters !== undefined);

  const top = (
    <header className={styles.top}>
      <h1>{t('forYou.title')}</h1>
      {feed && interests.length > 0 && (
        <span className={styles.count} data-testid="for-you-total-count">{totalActiveOffers}</span>
      )}
    </header>
  );

  const overlay = (
    <>
      {favourites.modal}
      {authOpen && (
        <AuthModal
          open
          description={t('forYou.authDescription')}
          onClose={() => {
            setAuthOpen(false);
            requestAnimationFrame(() => authTriggerRef.current?.focus());
          }}
          onAuthenticated={() => {
            setAuthOpen(false);
            setState({ kind: 'loading' });
            void loadFeed(null, null);
          }}
        />
      )}
    </>
  );

  return (
    <BuyerScreen section="favourites" className={design.screen} top={top} overlay={overlay}>
      <main className={`body ${styles.body}`} aria-busy={state.kind === 'loading' || geoLocating || undefined}>
        {state.kind === 'loading' && <SearchResultSkeletons />}

        {state.kind === 'anonymous' && (
          <>
            <div className={styles.empty} data-testid="for-you-guest">
              <FeedIllustration guest />
              <h2>{t('forYou.guestTitle')}</h2>
              <p>{t('forYou.guestText')}</p>
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primary}
                onClick={(event) => {
                  authTriggerRef.current = event.currentTarget;
                  setAuthOpen(true);
                }}
              >
                {t('auth.signIn')}
              </button>
              <Link href="/" className={styles.link}>{t('fav.find')}</Link>
            </div>
          </>
        )}

        {state.kind === 'error' && (
          <div className={styles.notice} role="alert" data-testid="for-you-error">
            <div>
              <SearchIcon name="alert" />
              <p><strong>{t('forYou.loadErrorTitle')}</strong> {t('fav.listErrorText')}</p>
            </div>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                setState({ kind: 'loading' });
                void loadFeed(selectedProductRef.current, buyerLocationRef.current);
              }}
            >
              <SearchIcon name="refresh" />{t('cabinet.retry')}
            </button>
          </div>
        )}

        {state.kind === 'ready' && interests.length === 0 && (
          <>
            <div className={styles.empty} data-testid="for-you-empty-interests">
              <FeedIllustration guest={false} />
              <h2>{t('forYou.emptyInterestsTitle')}</h2>
              <p>{t('forYou.emptyInterestsText')}</p>
            </div>
            <div className={styles.actions}>
              <Link href="/" className={styles.primary}>{t('fav.find')}</Link>
              <Link href="/nearby" className={styles.link} onClick={markNearbyIntent}>{t('search.seeNearby')}</Link>
            </div>
          </>
        )}

        {state.kind === 'ready' && interests.length > 0 && (
          <>
            <p className={styles.reason} data-testid="for-you-reason">{t('forYou.reason')}</p>

            <div className={styles.chips} role="group" aria-label={t('forYou.trackedProducts')} data-testid="for-you-chips">
              <button
                type="button"
                className={styles.chipAll}
                aria-pressed={selectedProductId === null}
                data-testid="for-you-chip-all"
                onClick={() => selectProduct(null)}
              >
                {t('forYou.allChip', { count: totalActiveOffers })}
              </button>
              {interests.map((interest) => {
                const active = selectedProductId === interest.product.id;
                const pending = unfollowPendingId === interest.product.id;
                return (
                  <div
                    key={interest.product.id}
                    className={styles.chipItem}
                    data-active={active || undefined}
                    data-testid={`for-you-chip-${interest.product.id}`}
                  >
                    <button
                      type="button"
                      className={styles.chipSelect}
                      aria-pressed={active}
                      lang={interest.product.nameLocale}
                      onClick={() => selectProduct(active ? null : interest.product.id)}
                    >
                      <span>{interest.product.name}</span>
                      <span className={styles.chipCount}>{interest.activeOffersCount}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.chipRemove}
                      disabled={unfollowPendingId !== null}
                      aria-busy={pending || undefined}
                      aria-label={t('forYou.unfollowAria', { name: interest.product.name })}
                      data-testid={`for-you-unfollow-${interest.product.id}`}
                      onClick={() => void unfollowProduct(interest.product.id)}
                    >
                      <SearchIcon name="close" />
                    </button>
                  </div>
                );
              })}
            </div>

            {unfollowFailedId !== null && (
              <p className={styles.errmsg} role="alert" data-testid="for-you-unfollow-error">
                <SearchIcon name="alert" />
                <span>{t('saved.productRemoveError')}</span>
              </p>
            )}

            {totalActiveOffers > 0 && (
              <div className={styles.toolbar}>
                {!geoActive ? (
                  <button
                    type="button"
                    className={styles.geoBtn}
                    disabled={geoLocating}
                    aria-busy={geoLocating || undefined}
                    data-testid="for-you-geo-button"
                    onClick={requestGeoSort}
                  >
                    <SearchIcon name="aim" />
                    <span>{geoLocating ? t('nearby.locating') : t('forYou.nearMe')}</span>
                  </button>
                ) : (
                  <div className={styles.geoActiveRow}>
                    <span className={styles.geoActiveLabel} data-testid="for-you-geo-active">
                      <SearchIcon name="pin" />
                      <span>{t('forYou.sortedNearMe')}</span>
                    </span>
                    <button
                      type="button"
                      className={styles.geoResetBtn}
                      data-testid="for-you-reset-geo-button"
                      onClick={resetGeoSort}
                    >
                      {t('forYou.sortActuality')}
                    </button>
                  </div>
                )}
              </div>
            )}

            {geoDenied && (
              <div className={styles.geoNotice} role="alert" data-testid="for-you-geo-denied">
                <SearchIcon name="alert" />
                <div>
                  <p>{t('forYou.geoDenied')}</p>
                  <button type="button" className={styles.link} disabled={geoLocating} onClick={requestGeoSort}>
                    {t('search.geoRetry')}
                  </button>
                </div>
              </div>
            )}

            {totalActiveOffers === 0 && (
              <div className={styles.emptyCompact} data-testid="for-you-no-offers">
                <h2>{t('forYou.noOffersTitle')}</h2>
                <p>{t('forYou.noOffersText')}</p>
                <div className={styles.actions}>
                  <Link href="/" className={styles.primary}>{t('fav.find')}</Link>
                  <Link href="/nearby" className={styles.link} onClick={markNearbyIntent}>{t('search.seeNearby')}</Link>
                </div>
              </div>
            )}

            {totalActiveOffers > 0 && selectedProductId !== null && offers.length === 0 && (
              <div className={styles.emptyCompact} data-testid="for-you-no-offers-product">
                <h2>{t('forYou.noOffersProductTitle')}</h2>
                <button type="button" className={styles.secondary} onClick={() => selectProduct(null)}>
                  {t('forYou.showAll')}
                </button>
              </div>
            )}

            {showsStraightDistance && (
              <span className={design.distanceNote} id="for-you-distance-note">{t('offer.distanceStraightLineNote')}</span>
            )}

            {offers.length > 0 && (
              <ul
                className={styles.list}
                aria-label={t('forYou.offersList')}
                aria-describedby={showsStraightDistance ? 'for-you-distance-note' : undefined}
                data-testid="for-you-offers-list"
              >
                {offers.map((offer) => {
                  const entry = favourites.state.kind === 'ready'
                    ? favourites.state.favourites.find((fav) => fav.offerId === offer.id && fav.locationId === offer.location.id)
                    : undefined;
                  const active = Boolean(entry);
                  const pending = favourites.pendingId !== null && (favourites.pendingId === offer.id || favourites.pendingId === entry?.id);
                  return (
                    <li key={offer.id}>
                      <SearchResultCard
                        offer={offer}
                        distanceBasis={feed?.distanceBasis}
                        detailHref={`/offers/${offer.id}?return=%2Ffor-you`}
                        heart={
                          <button
                            type="button"
                            className={design.heart}
                            data-testid="favourite-heart"
                            data-error={favourites.error && favouriteTargetId === offer.id || undefined}
                            aria-label={active ? t('fav.remove') : t('fav.save')}
                            aria-pressed={active}
                            aria-busy={pending}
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
            )}
          </>
        )}
      </main>
    </BuyerScreen>
  );
}
