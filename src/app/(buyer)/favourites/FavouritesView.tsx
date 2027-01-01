'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { pluralForm } from '../../../i18n/format';
import type { BuyerKey } from '../../../i18n/keys';
import type { Favourite } from '../../../modules/favourites/contracts/favourites.contract';
import { interestsResponseSchema, type BuyerInterest } from '../../../modules/interests/contracts/interests.contract';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import { priceBasisText } from '../../../modules/offers/price-unit/price-basis';
import { WholesaleLine } from '../_ui/WholesaleLine';
import { formatAmount } from '../../_components/format-amount';
import { watchSessionChanges } from '../../_components/session-change';
import { BuyerScreen, markBuyerOfferOpened } from '../_ui/buyer-ui';
import { KaidaMark } from '../_ui/KaidaMark';
import { ConfirmationBadge } from '../_ui/SearchResultCard';
import { SearchIcon } from '../_ui/SearchIcon';
import design from '../_ui/search-results.module.css';
import { useFavourites } from '../_ui/use-favourites';
import styles from './favourites.module.css';

// UI-31-01/02: unified «Сохранённое» screen at /favourites with consistent top-right filled Heart button,
// undo («Вернуть») toast for removable available offers, rollback on error, and no push to empty /for-you when 0 interests.

const SCROLL_KEY = 'kaida-favourites-scroll';

type TrackedProductsState =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'error' }
  | { kind: 'ready'; items: BuyerInterest[] };

type UndoCandidate = {
  id: string;
  offerId: string;
  locationId: string;
  title: string;
};

function useTrackedProducts() {
  const { locale } = useI18n();
  const [state, setState] = useState<TrackedProductsState>({ kind: 'loading' });
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const epoch = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++epoch.current;
    let next: TrackedProductsState;
    try {
      const response = await fetch(`/api/interests?locale=${locale}`, { cache: 'no-store' });
      if (response.status === 401) next = { kind: 'anonymous' };
      else if (!response.ok) next = { kind: 'error' };
      else {
        const parsed = interestsResponseSchema.parse(await response.json());
        next = { kind: 'ready', items: parsed.interests };
      }
    } catch {
      next = { kind: 'error' };
    }
    if (ticket === epoch.current) setState(next);
  }, [locale]);

  useEffect(() => {
    const lifetime = epoch;
    let active = true;
    const off = watchSessionChanges((revalidate) => {
      epoch.current++;
      setState({ kind: 'loading' });
      setPendingId(null);
      setFailedId(null);
      if (active && revalidate) void load();
    });
    void load();
    return () => {
      active = false;
      lifetime.current++;
      off();
    };
  }, [load]);

  const remove = useCallback(async (productId: string) => {
    if (pendingId !== null) return;
    const ticket = ++epoch.current;
    setPendingId(productId);
    setFailedId(null);
    try {
      const response = await fetch(`/api/interests/${productId}`, { method: 'DELETE', cache: 'no-store' });
      if (ticket !== epoch.current) return;
      if (response.status === 401) {
        setState({ kind: 'anonymous' });
        return;
      }
      if (!response.ok) throw new Error('Interest delete failed');
      setState((current) =>
        current.kind === 'ready'
          ? { kind: 'ready', items: current.items.filter((item) => item.product.id !== productId) }
          : current,
      );
    } catch {
      if (ticket === epoch.current) setFailedId(productId);
    } finally {
      if (ticket === epoch.current) setPendingId(null);
    }
  }, [pendingId]);

  return { state, pendingId, failedId, reload: load, remove };
}

function Thumb({ photoId, unavailable = false }: { photoId?: string; unavailable?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.thumb} data-unavailable={unavailable || undefined}>
      <KaidaMark className={styles.logo} />
      {/* eslint-disable-next-line @next/next/no-img-element -- existing ordinary media authorization */}
      {photoId && !failed && <img src={photoUrl(photoId, 'thumb')} alt="" loading="lazy" onError={() => setFailed(true)} />}
    </div>
  );
}

// UI-31-02: filled Heart button in the consistent top-right card corner (replaces «Убрать из сохранённого» text link).
function HeartRemoveButton({
  entry,
  itemTitle,
  fav,
  failed,
  onRemove,
}: {
  entry: Favourite;
  itemTitle: string;
  fav: ReturnType<typeof useFavourites>;
  failed: boolean;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const pending = fav.pendingId === entry.id;
  return (
    <button
      type="button"
      className={styles.heart}
      data-testid="favourite-heart"
      aria-label={t('fav.removeItemAria', { name: itemTitle })}
      aria-pressed={true}
      aria-busy={pending || undefined}
      data-error={failed || undefined}
      disabled={fav.pendingId !== null}
      onClick={(event) => {
        event.stopPropagation();
        onRemove();
      }}
    >
      <SearchIcon name="heart" filled />
    </button>
  );
}

function RemoveError({ text }: { text: string }) {
  return <p className={styles.errmsg} role="alert"><SearchIcon name="alert" />{text}</p>;
}

function AvailableCard({
  entry,
  onOpen,
  heart,
  failed,
}: {
  entry: Extract<Favourite, { state: 'available' }>;
  onOpen: () => void;
  heart: React.ReactNode;
  failed: boolean;
}) {
  const { t } = useI18n();
  const offer = entry.offer;
  const basis = offer.price ? priceBasisText(offer.price.unit, offer.pack) : null;
  return (
    <article className={`linkcard ${styles.card}`} aria-labelledby={`saved-${entry.id}`}>
      {heart}
      <div className={styles.row}>
        <Thumb photoId={offer.coverPhotoId} />
        <div className={styles.info}>
          <h3 className={styles.title} id={`saved-${entry.id}`} lang={offer.product.nameLocale}>
            <Link href={`/offers/${entry.offerId}?return=%2Ffavourites`} className="stretch" onClick={() => { markBuyerOfferOpened(); onOpen(); }}>{offer.product.name}</Link>
          </h3>
          {offer.price && <div className={styles.price}><b>{formatAmount(offer.price.amount)} ₸</b>{basis && <> <span>{basis}</span></>}</div>}
          <WholesaleLine offer={offer} />
          <ConfirmationBadge offer={offer} className={styles.fresh} />
          <p className={styles.label} data-testid="card-point">{offer.location.name}</p>
          <p className={styles.caption} data-testid="card-seller">{offer.seller.displayName}</p>
        </div>
      </div>
      {failed && <RemoveError text={t('fav.removeError')} />}
    </article>
  );
}

function UnavailableCard({
  entry,
  heart,
  failed,
}: {
  entry: Extract<Favourite, { state: 'unavailable' }>;
  heart: React.ReactNode;
  failed: boolean;
}) {
  const { t } = useI18n();
  return (
    <article className={styles.card} data-unavailable="true" aria-labelledby={`saved-${entry.id}`}>
      {heart}
      <div className={styles.row}>
        <Thumb key={entry.coverPhotoId ?? ''} photoId={entry.coverPhotoId} unavailable />
        <div className={styles.info}>
          <span className={styles.state} data-testid="unavailable-line"><SearchIcon name="blocked" /><span>{t('fav.unavailable')}</span></span>
          <h3 className={styles.title} id={`saved-${entry.id}`} lang={entry.titleLocale}>{entry.title}</h3>
          <p className={styles.caption} data-testid="unavailable-line">{entry.sellerName} · {entry.pointName}</p>
        </div>
      </div>
      {failed && <RemoveError text={t('fav.removeError')} />}
    </article>
  );
}

function TrackedProductCard({
  item,
  pending,
  disabled,
  failed,
  onRemove,
}: {
  item: BuyerInterest;
  pending: boolean;
  disabled: boolean;
  failed: boolean;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const searchHref = `/?q=${encodeURIComponent(item.product.name)}&product=${encodeURIComponent(item.product.id)}`;
  return (
    <article className={styles.productCard} data-testid={`saved-product-${item.product.id}`} aria-labelledby={`saved-product-${item.product.id}`}>
      <div className={styles.productHead}>
        <h3 className={styles.title} id={`saved-product-${item.product.id}`} lang={item.product.nameLocale}>{item.product.name}</h3>
      </div>
      {failed && <RemoveError text={t('saved.productRemoveError')} />}
      <div className={styles.productFooter}>
        <Link href={searchHref} className={styles.link}>{t('saved.productFind')}</Link>
        <button type="button" className={styles.link} disabled={disabled} aria-busy={pending || undefined} onClick={onRemove}>
          {pending ? t('saved.productRemoving') : failed ? t('fav.removeAgain') : t('saved.productRemove')}
        </button>
      </div>
    </article>
  );
}

function Illustration({ guest }: { guest: boolean }) {
  return guest ? (
    <svg viewBox="0 0 240 180" aria-hidden="true"><path d="M120 150s-62-38-62-84a30 30 0 0 1 62-10 30 30 0 0 1 62 10c0 46-62 84-62 84z" fill="var(--brand-tint-2)" /><circle cx="120" cy="86" r="18" fill="var(--brand)" /><rect x="112" y="84" width="16" height="14" rx="3" fill="var(--bg-sheet)" /><path d="M114 84v-5a6 6 0 0 1 12 0v5" fill="none" stroke="var(--bg-sheet)" strokeWidth="3" /></svg>
  ) : (
    <svg viewBox="0 0 240 180" aria-hidden="true"><path d="M120 150s-62-38-62-84a30 30 0 0 1 62-10 30 30 0 0 1 62 10c0 46-62 84-62 84z" fill="var(--brand-soft)" /><circle cx="96" cy="76" r="8" fill="var(--brand)" fillOpacity="0.28" /><circle cx="144" cy="76" r="8" fill="var(--brand)" fillOpacity="0.28" /><rect x="82" y="104" width="76" height="10" rx="5" fill="var(--brand)" fillOpacity="0.48" /></svg>
  );
}

function Skeletons() {
  return <>{[[90, 45, 70], [80, 40, 65], [85, 50, 60]].map((widths, index) => (
    <div key={index} className={styles.card} aria-hidden="true" data-testid="favourite-skeleton">
      <div className={styles.row}>
        <div className={styles.thumb} />
        <div className={styles.info} style={{ gap: 8 }}>{widths.map((width, i) => <span key={i} className={`sk ${styles.skeleton}`} style={{ width: `${width}%`, height: [16, 20, 14][i] }} />)}</div>
      </div>
      <span className={`sk ${styles.skeleton}`} style={{ width: '50%', height: 22, borderRadius: 6 }} />
    </div>
  ))}</>;
}

export function FavouritesView() {
  const { t } = useI18n();
  const fav = useFavourites();
  const tracked = useTrackedProducts();
  const list = useRef<HTMLElement>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const pendingUndoRef = useRef<UndoCandidate | null>(null);
  const [undoItem, setUndoItem] = useState<UndoCandidate | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoError, setUndoError] = useState(false);

  useEffect(() => {
    if (fav.state.kind !== 'ready') return;
    try {
      const y = Number(sessionStorage.getItem(SCROLL_KEY) ?? 0);
      if (Number.isFinite(y)) requestAnimationFrame(() => list.current?.scrollTo(0, y));
    } catch { /* Scroll restoration is optional. */ }
  }, [fav.state.kind]);

  // Show undo toast once removal of an available offer has genuinely succeeded (never on error/rollback).
  useEffect(() => {
    const candidate = pendingUndoRef.current;
    if (!candidate || fav.pendingId !== null) return;
    if (fav.error) {
      pendingUndoRef.current = null;
      return;
    }
    if (fav.state.kind === 'ready' && !fav.state.favourites.some((entry) => entry.id === candidate.id)) {
      pendingUndoRef.current = null;
      setUndoError(false);
      setUndoItem(candidate);
    }
  }, [fav.pendingId, fav.error, fav.state]);

  useEffect(() => {
    if (!undoItem || undoBusy) return;
    const timer = window.setTimeout(() => setUndoItem(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [undoItem, undoBusy]);

  const handleRemoveOffer = (entry: Favourite) => {
    setUndoItem(null);
    setUndoError(false);
    setRemoving(entry.id);
    pendingUndoRef.current = entry.state === 'available'
      ? { id: entry.id, offerId: entry.offerId, locationId: entry.locationId, title: entry.offer.product.name }
      : null;
    void fav.remove(entry.id);
  };

  const handleUndo = async () => {
    if (!undoItem || undoBusy) return;
    setUndoBusy(true);
    setUndoError(false);
    try {
      const response = await fetch('/api/favourites', {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerId: undoItem.offerId, locationId: undoItem.locationId }),
      });
      if (!response.ok) throw new Error('Undo failed');
      setUndoItem(null);
      await fav.reload();
    } catch {
      setUndoError(true);
    } finally {
      setUndoBusy(false);
    }
  };

  const rememberScroll = () => { try { sessionStorage.setItem(SCROLL_KEY, String(list.current?.scrollTop ?? 0)); } catch { /* Scroll persistence is optional. */ } };

  const offers = fav.state.kind === 'ready' ? fav.state.favourites : [];
  const products = tracked.state.kind === 'ready' ? tracked.state.items : [];
  const totalCount = offers.length + products.length;
  const bothLoading = fav.state.kind === 'loading' && tracked.state.kind === 'loading';
  const guest = fav.state.kind === 'anonymous' && (tracked.state.kind === 'anonymous' || tracked.state.kind === 'loading');
  const offersReadyOrSettled = fav.state.kind === 'ready';
  const productsSettledEmpty = tracked.state.kind === 'anonymous' || (tracked.state.kind === 'ready' && products.length === 0);
  const showEmpty = offersReadyOrSettled && offers.length === 0 && productsSettledEmpty;
  const showSections = offers.length > 0 && products.length > 0;

  const top = (
    <header className={styles.top}>
      <h1>{t('fav.title')}</h1>
      {totalCount > 0 && <span className={styles.count}>{t(`fav.count.${pluralForm(totalCount)}` as BuyerKey, { count: totalCount })}</span>}
    </header>
  );
  return (
    <BuyerScreen section="favourites" className={design.screen} top={top} overlay={fav.modal}>
      <main ref={list} className={`body ${styles.body}`} aria-busy={bothLoading || undefined}>
        {undoItem && (
          <div className={styles.undoToast} role="status" aria-live="polite" data-testid="fav-undo-toast">
            <span>{t('fav.removedToast', { name: undoItem.title })}</span>
            <button
              type="button"
              className={styles.undoButton}
              data-testid="fav-undo-button"
              disabled={undoBusy}
              onClick={() => void handleUndo()}
            >
              {t('fav.undo')}
            </button>
          </div>
        )}
        {undoError && <RemoveError text={t('fav.undoError')} />}
        {(bothLoading || (fav.state.kind === 'loading' && tracked.state.kind !== 'error' && products.length === 0)) && <Skeletons />}
        {guest && <>
          <div className={styles.empty}><Illustration guest /><h2>{t('fav.signInTitle')}</h2><p>{t('fav.guestText')}</p></div>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={fav.signIn}>{t('auth.signIn')}</button>
            <Link href="/" className={styles.link}>{t('fav.find')}</Link>
          </div>
        </>}
        {fav.state.kind === 'error' && (
          <div className={styles.notice} role="alert">
            <div><SearchIcon name="alert" /><p><strong>{t('fav.listErrorTitle')}</strong> {t('fav.listErrorText')}</p></div>
            <button type="button" className={styles.secondary} onClick={() => void fav.reload()}><SearchIcon name="refresh" />{t('cabinet.retry')}</button>
          </div>
        )}
        {tracked.state.kind === 'error' && !guest && (
          <div className={styles.notice} role="alert" data-testid="saved-products-error">
            <div><SearchIcon name="alert" /><p><strong>{t('saved.productsLoadErrorTitle')}</strong> {t('fav.listErrorText')}</p></div>
            <button type="button" className={styles.secondary} onClick={() => void tracked.reload()}><SearchIcon name="refresh" />{t('cabinet.retry')}</button>
          </div>
        )}
        {showEmpty && <>
          <div className={styles.empty}><Illustration guest={false} /><h2>{t('fav.emptyTitle')}</h2><p>{t('fav.emptyText')}</p></div>
          <div className={styles.actions}>
            <Link href="/" className={styles.primary}>{t('fav.find')}</Link>
          </div>
        </>}
        {offers.length > 0 && (
          <section className={styles.section} data-testid="saved-offers-section" aria-label={t('saved.section.offers', { count: offers.length })}>
            {showSections && <h2 className={styles.sectionTitle}>{t('saved.section.offers', { count: offers.length })}</h2>}
            {offers.map((entry) => {
              const failed = fav.error && removing === entry.id;
              const itemTitle = entry.state === 'available' ? entry.offer.product.name : entry.title;
              const heart = (
                <HeartRemoveButton
                  entry={entry}
                  itemTitle={itemTitle}
                  fav={fav}
                  failed={failed}
                  onRemove={() => handleRemoveOffer(entry)}
                />
              );
              return (
                <div key={entry.id} data-testid="favourite-entry">
                  {entry.state === 'available'
                    ? <AvailableCard entry={entry} onOpen={rememberScroll} heart={heart} failed={failed} />
                    : <UnavailableCard entry={entry} heart={heart} failed={failed} />}
                </div>
              );
            })}
          </section>
        )}
        {products.length > 0 && (
          <section className={styles.section} data-testid="saved-products-section" aria-label={t('saved.section.products', { count: products.length })}>
            <h2 className={styles.sectionTitle}>{t('saved.section.products', { count: products.length })}</h2>
            <Link href="/for-you" className={styles.forYouEntry} data-testid="favourites-for-you-link">
              <span className={styles.forYouEntryText}>
                <span className={styles.forYouEntryTitle}>{t('forYou.openFeed')}</span>
                <span className={styles.forYouEntryHint}>{t('forYou.homeHint')}</span>
              </span>
              <SearchIcon name="right" />
            </Link>
            {products.map((item) => (
              <TrackedProductCard
                key={item.product.id}
                item={item}
                pending={tracked.pendingId === item.product.id}
                disabled={tracked.pendingId !== null}
                failed={tracked.failedId === item.product.id}
                onRemove={() => void tracked.remove(item.product.id)}
              />
            ))}
          </section>
        )}
      </main>
    </BuyerScreen>
  );
}
