'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SellerOfferView } from '../../../modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '../../../modules/offers/drafts/offer-draft.contract';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import { previewHref } from '../../../modules/offers/preview/preview-link';
import type { SellerChangeSetView } from '../../../modules/seller-input/contracts/seller-change-set.contract';
import type { SellerView } from '../../../modules/sellers/contracts/seller.contract';
import type { SupportTelegram } from '../../../modules/legal/support-telegram';
import type { SupportWhatsapp } from '../../../modules/legal/support-whatsapp';
import type { SellerTextSubmissionSummary } from '../../../modules/seller-text-input/contracts/seller-text-input.contract';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import { formatAmount } from '../../_components/format-amount';
import { Bar, DesktopSplit, focusPointEditLabel, Ic, LoadError, LoginRequired, Phone, type PhoneLayout, PointEditLabel, Sheet, SkeletonRows, Thumb, Toast, TOAST_MS, UNDO_TOAST_MS } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import { applyQuickDeactivate, canQuickDeactivate, canQuickEditPrice, undoQuickDeactivate } from '../_kaida/quick-price-toggle';
import { ActualityScreen, ActualityTask, daysLabel, FreshPlaque, useReconfirm } from './ActualityScreens';
import { CardEditor, type CardEditorInitial, type CardEditorMode } from './CardEditor';
import { InputMethodCards, SellerTradingPoints } from './SellerTradingPoints';
import { availableSellerInputMethods, safeSellerBack, type SellerInputMethod } from './input-hub';
import { valuesFromChangeSet, type CardValues } from './card-editor-state';
import { findCard, groupCards, isOneTapCard, missingDraftFields, pluralKey, showcaseEntries, type SellerCard } from './card-model';
import { WholesaleLine } from '../../(buyer)/_ui/WholesaleLine';
import { BulkToast, useBulkConfirm } from './useBulkConfirm';
import { ConfirmationBadge } from '../../(buyer)/_ui/SearchResultCard';
import type { SearchOffer } from '../../../modules/search/contracts/search.contract';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import desktop from './seller-desktop.module.css';
import { SellerFeedbackSummaryBlock } from './SellerFeedbackSummary';
import { ComplaintsTask } from './SellerComplaints';
import { countShowcaseByPoint, filterShowcaseEntries, filterShowcaseTab, normalizeShowcaseQuery, resolveShowcaseTab, shouldShowShowcaseSearch } from './showcase-filter';
import { RemovalTask } from './RemovalTask';
import { QuickPriceSheet } from './QuickPriceSheet';
import { PilotSellerInviteOnly } from './PilotSellerInviteOnly';

type Data =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'error' }
  | { kind: 'ready'; seller: SellerView | null; pilotSellerAllowed: boolean; offers: SellerOfferView[]; drafts: OfferDraftView[] };

function useShowcaseData(locale: string) {
  const [data, setData] = useState<Data>({ kind: 'loading' });
  const request = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const options = { cache: 'no-store', signal: controller.signal } as const;
    try {
      const sellerResponse = await fetch(`/api/seller/me?locale=${locale}`, options);
      if (controller.signal.aborted) return false;
      if (sellerResponse.status === 401) { setData({ kind: 'anonymous' }); return true; }
      if (!sellerResponse.ok) throw new Error('seller');
      const { seller, pilotSellerAllowed = true } = await sellerResponse.json() as { seller: SellerView | null; pilotSellerAllowed?: boolean };
      if (controller.signal.aborted) return false;
      if (!seller) { setData({ kind: 'ready', seller: null, pilotSellerAllowed, offers: [], drafts: [] }); return true; }
      const [offersResponse, draftsResponse] = await Promise.all([
        fetch(`/api/seller/offers?locale=${locale}`, options),
        fetch('/api/seller/drafts', options),
      ]);
      if (!offersResponse.ok || !draftsResponse.ok) throw new Error('offers');
      const { offers } = await offersResponse.json() as { offers: SellerOfferView[] };
      const { drafts } = await draftsResponse.json() as { drafts: OfferDraftView[] };
      if (controller.signal.aborted) return false;
      setData({ kind: 'ready', seller, pilotSellerAllowed, offers, drafts });
      return true;
    } catch {
      // Keep already shown data if a refresh fails.
      if (!controller.signal.aborted) setData((current) => current.kind === 'ready' ? current : { kind: 'error' });
      return false;
    }
  }, [locale]);
  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0);
    return () => {
      window.clearTimeout(timer);
      request.current?.abort();
    };
  }, [reload]);
  return { data, reload };
}

type QuickToast =
  | { kind: 'disabled'; offerId: string; title: string }
  | { kind: 'undone'; title: string }
  | { kind: 'confirmed'; title: string }
  | { kind: 'price'; old: string; new: string }
  | { kind: 'error' };

type QuickCardActions = {
  busy: boolean;
  openPrice: (offer: SellerOfferView) => void;
  deactivate: (offer: SellerOfferView) => Promise<void>;
  activate: (offer: SellerOfferView) => Promise<void>;
  confirmCard: (card: SellerCard) => Promise<void>;
};

function useQuickActions(reload: () => Promise<boolean>) {
  const { t } = useSellerI18n();
  const [busyOfferId, setBusyOfferId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [toast, setToast] = useState<QuickToast | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.kind === 'disabled' ? UNDO_TOAST_MS : TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function changeStatus(offerId: string, change: () => Promise<{ ok: boolean }>, success: QuickToast) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyOfferId(offerId);
    setToast(null);
    try {
      const result = await change();
      if (result.ok) await reload();
      setToast(result.ok ? success : { kind: 'error' });
    } finally {
      busyRef.current = false;
      setBusyOfferId(null);
    }
  }

  function deactivate(offer: SellerOfferView) {
    return changeStatus(offer.id, () => applyQuickDeactivate(offer), { kind: 'disabled', offerId: offer.id, title: offer.product.name });
  }

  function activate(offer: SellerOfferView) {
    return changeStatus(offer.id, () => undoQuickDeactivate(offer.id), { kind: 'undone', title: offer.product.name });
  }

  function confirmCard(card: SellerCard) {
    return changeStatus(
      card.cardId,
      async () => {
        try {
          const response = await fetch('/api/seller/actuality/confirm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cardIds: [card.cardId] }),
          });
          return { ok: response.ok };
        } catch {
          return { ok: false };
        }
      },
      { kind: 'confirmed', title: card.lead.product.name },
    );
  }

  let feedback: React.ReactNode = null;
  if (toast?.kind === 'disabled') {
    const { offerId, title } = toast;
    feedback = <Toast action={{ label: t('quickToggle.undo'), onClick: () => void changeStatus(offerId, () => undoQuickDeactivate(offerId), { kind: 'undone', title }) }}><span className={frame.quickToastText}>{t('quickToggle.disabledToast', { title })}</span></Toast>;
  } else if (toast?.kind === 'undone') {
    feedback = <Toast><span className={frame.quickToastText}>{t('quickToggle.undoneToast', { title: toast.title })}</span></Toast>;
  } else if (toast?.kind === 'confirmed') {
    feedback = <Toast><span className={frame.quickToastText}>{t('showcase.confirmCardDone')}</span></Toast>;
  } else if (toast?.kind === 'price') {
    feedback = <Toast><span className={frame.quickToastText}>{t('quickPrice.updatedToast', { old: formatAmount(toast.old), new: formatAmount(toast.new) })}</span></Toast>;
  } else if (toast?.kind === 'error') {
    feedback = <Toast tone="warn">{t('quickToggle.error')}</Toast>;
  }

  return { busyOfferId, deactivate, activate, confirmCard, feedback, setToast };
}

const noticeText: Record<string, MessageKey> = {
  updated: 'showcase.updated',
  enabled: 'notice.enabled',
  disabled: 'notice.disabled',
  batch: 'notice.batch',
  draftSaved: 'card.draftSaved',
  reconfirmed: 'actuality.confirmed',
  restored: 'archive.restored',
};

// AI-S01 «Моя витрина» · AI off (seller-showcase-editor §2): one primary action, cards grouped by product across
// points, drafts, the incomplete-card reminder; the editor and the card screen replace it while open.
export function SellerShowcase({ commentTranslationEnabled = false, textInputEnabled = false, voiceInputEnabled = false, photoInputEnabled = false, complaintsEnabled = false, supportTelegram = null, supportWhatsapp = null }: { commentTranslationEnabled?: boolean; textInputEnabled?: boolean; voiceInputEnabled?: boolean; photoInputEnabled?: boolean; complaintsEnabled?: boolean; supportTelegram?: SupportTelegram | null; supportWhatsapp?: SupportWhatsapp | null }) {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { data, reload } = useShowcaseData(locale);
  const quick = useQuickActions(reload);
  const [priceSelection, setPriceSelection] = useState<{ offerId: string; screenCard: string | null } | null>(null);
  const bulk = useBulkConfirm({ onChanged: reload });
  const textReviews = useTextReviews(textInputEnabled && data.kind === 'ready' && data.seller !== null, data);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [notice, setNotice] = useState<{ kind: string; text: MessageKey; offerId: string | null } | null>(null);
  const [override, setOverride] = useState<{ key: string; initial: CardEditorInitial } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const tab = params.get('tab') === 'drafts' ? 'drafts' : 'all';
  // UI-14-02 & UI-15-03: creation sheet offers only available creation methods; «Цены» lives permanently in Nav.
  const methods = availableSellerInputMethods(textInputEnabled, { allowBatchCreate: true, hasEditableOffers: false, voiceInputEnabled, photoInputEnabled });
  const canChooseMethod = methods.length > 1;

  // Messages from the review page (`notice=`, `offer=`) are read once, then removed from the address.
  const noticeKind = params.get('notice');
  const noticeOffer = params.get('offer');
  useEffect(() => {
    if (!noticeKind || data.kind !== 'ready') return;
    const offer = data.offers.find((item) => item.id === noticeOffer);
    const text: MessageKey = noticeKind === 'created'
      ? (offer?.buyerVisible ? 'showcase.published' : 'notice.created')
      : noticeText[noticeKind] ?? 'notice.updated';
    const timer = window.setTimeout(() => {
      setNotice({ kind: noticeKind, text, offerId: noticeOffer });
      const rest = new URLSearchParams(params);
      rest.delete('notice');
      rest.delete('offer');
      router.replace(rest.size > 0 ? `/seller?${rest.toString()}` : '/seller', { scroll: false });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [noticeKind, noticeOffer, data, params, router]);

  useEffect(() => {
    if (!notice || notice.kind === 'created') return;
    const timer = window.setTimeout(() => setNotice(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const navigate = useCallback((href: string) => {
    setNotice(null);
    setPriceSelection(null);
    router.push(href, { scroll: false });
  }, [router]);
  const go = useCallback((query: string) => {
    navigate(query ? `/seller?${query}` : '/seller');
  }, [navigate]);
  // seller-ai-text-real-parser §19: an editor or card opened from another seller screen (a list review, a point's
  // products) returns there; only seller paths are accepted.
  const back = params.get('back');
  const closeOverlay = useCallback(() => {
    setOverride(null);
    setPriceSelection(null);
    const destination = safeSellerBack(back, tab === 'drafts' ? '/seller?tab=drafts' : '/seller');
    if (destination === back) router.push(destination, { scroll: false });
    else router.replace(destination, { scroll: false });
  }, [router, tab, back]);

  const onboardingCta = (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button type="button" className="btn btn-p lg" style={{ flex: '1 1 11rem' }} data-testid="showcase-add-cta"
        onClick={() => canChooseMethod ? setSourceOpen(true) : go('new=1')}
        aria-haspopup={canChooseMethod ? 'dialog' : undefined}>
        <SellerIcon name="plus" size={20} />{t('showcase.addCta')}
      </button>
    </div>
  );
  const screen = (content: React.ReactNode, extra?: React.ReactNode, layout: PhoneLayout = 'narrow') => (
    <Phone layout={layout}>
      <Bar title={t('showcase.title')} />
      {content}
      {extra}
      <Nav active="showcase" />
      {sourceOpen && canChooseMethod && (
        <SourceSheet
          methods={methods}
          onClose={() => setSourceOpen(false)}
          onSelect={(method) => {
            setSourceOpen(false);
            if (method === 'manual') go('new=1');
            else navigate(
              method === 'batch' ? '/seller/batch?back=%2Fseller'
                : method === 'price-list' ? '/seller/price-list'
                  : method === 'voice' ? '/seller/voice-input'
                    : method === 'photo' ? '/seller/photo-input'
                      : '/seller/text-input',
            );
          }}
        />
      )}
    </Phone>
  );

  if (data.kind === 'anonymous') return screen(<LoginRequired />);
  if (data.kind === 'loading') return screen(<main className={`body ${frame.list}`} aria-busy="true"><SkeletonRows /></main>);
  if (data.kind === 'error') return screen(<main className={`body ${frame.list}`}><LoadError title={t('offers.loadError')} onRetry={reload} /></main>);
  if (!data.seller && !data.pilotSellerAllowed) {
    return <PilotSellerInviteOnly activeTab="showcase" title={t('showcase.title')} supportTelegram={supportTelegram} supportWhatsapp={supportWhatsapp} />;
  }

  const cards = groupCards(data.offers);
  const screenCard = params.get('card');
  const quickActions: QuickCardActions = {
    busy: quick.busyOfferId !== null,
    openPrice: (offer) => setPriceSelection({ offerId: offer.id, screenCard }),
    deactivate: quick.deactivate,
    activate: quick.activate,
    confirmCard: quick.confirmCard,
  };
  const priceCard = priceSelection?.screenCard === screenCard ? findCard(cards, priceSelection.offerId) : undefined;
  const priceOffer = priceCard?.offers.find((offer) => offer.id === priceSelection?.offerId);
  const priceSheet = priceCard && priceOffer && canQuickEditPrice(priceOffer, priceCard.removal) && (
    <QuickPriceSheet key={priceOffer.id} card={priceCard} offer={priceOffer} multiPoint={priceCard.offers.length > 1} commonPrice={priceCard.commonPrice}
      onClose={() => setPriceSelection(null)}
      onSuccess={async (old, next) => {
        await reload();
        setPriceSelection(null);
        quick.setToast({ kind: 'price', old, new: next });
      }}
      onRefresh={reload}
      onOpenFullEditor={() => {
        const safeBack = safeSellerBack(back);
        go(`edit=${priceCard.cardId}${safeBack === '/seller' ? '' : `&back=${encodeURIComponent(safeBack)}`}`);
      }} />
  );
  const quickLayer = priceSheet || quick.feedback;
  // offer-actuality: archived cards live only in «Архив»; due ones (oldest first) feed the task and «Актуальность».
  const archivedCards = cards.filter((card) => card.actuality?.archived);
  const liveCards = cards.filter((card) => !card.actuality?.archived);
  const dueCards = liveCards.filter((card) => card.actuality?.due)
    .sort((a, b) => a.actuality!.lastConfirmedAt.localeCompare(b.actuality!.lastConfirmedAt));
  // actuality-words Q1: the one tap confirms live due cards that buyers still see; hidden ones are confirmed row by row.
  const oneTapCards = dueCards.filter(isOneTapCard);
  const overlay = (
    <Overlays
      cards={cards}
      dueCards={dueCards}
      oneTapCards={oneTapCards}
      bulk={bulk}
      drafts={data.drafts}
      seller={data.seller}
      commentTranslationEnabled={commentTranslationEnabled}
      override={override}
      back={back}
      externalNotice={notice && notice.kind !== 'created' ? t(notice.text) : null}
      quickActions={quickActions}
      quickLayer={quickLayer}
      onClose={closeOverlay}
      onSaved={(kind) => {
        if (kind === 'draftSaved') setNotice({ kind, text: 'card.draftSaved', offerId: null });
        reload();
        closeOverlay();
      }}
      onRefresh={reload}
      onConfirmAll={async () => {
        if (await bulk.confirmAll(oneTapCards.map((card) => card.cardId))) closeOverlay();
      }}
      onReload={(values, photoIds) => {
        setOverride({ key: String(Date.now()), initial: { values, photoIds } });
        reload();
      }}
      go={go}
    />
  );
  if (isOverlayOpen(params, cards, data.drafts)) return overlay;

  // seller-removal-notify: removed cards are never archived (they are outside actuality), so they are all live.
  const view = params.get('view') === 'overview' ? 'overview' : 'products';
  const removedCards = liveCards.filter((card) => card.removal);
  const allEntries = showcaseEntries(liveCards, data.drafts);
  const shownTab = resolveShowcaseTab(params.get('tab'), { removed: removedCards.length });
  const tabEntries = filterShowcaseTab(allEntries, shownTab);
  const locations = data.seller?.locations ?? [];
  const showSearch = shouldShowShowcaseSearch(liveCards.length, data.drafts.length);
  const showPointChips = locations.length >= 2;
  const activePoint = showPointChips ? locations.find((location) => location.id === selectedLocationId) : undefined;
  const effectiveLocationId = activePoint?.id ?? null;
  const query = showSearch ? searchQuery : '';
  const hasQuery = normalizeShowcaseQuery(query) !== '';
  const pointCounts = countShowcaseByPoint(tabEntries, locations);
  const overviewPointCounts = countShowcaseByPoint(allEntries, locations);
  const filteredEntries = filterShowcaseEntries(tabEntries, {
    query,
    locationId: effectiveLocationId,
    locationNames: new Map(locations.map((location) => [location.id, location.name])),
  });
  const liveVisibleCount = liveCards.filter((card) => isOnShowcase(card)).length;
  const hiddenCount = liveCards.filter((card) => !card.removal && (card.actuality?.stage === 'hidden' || !card.live)).length;
  const dueVisibleCount = oneTapCards.length;
  const noMatches = tabEntries.length > 0 && filteredEntries.length === 0;
  const filterEmptyText = activePoint
    ? hasQuery
      ? t('showcase.filterEmptyBoth', { name: activePoint.name, query: query.trim() })
      : t('showcase.filterEmptyPoint', { name: activePoint.name })
    : t('showcase.filterEmptySearch', { query: query.trim() });
  const singlePointBar = locations.length === 1 && (
    <div className={frame.pointSelectorBar} data-testid="showcase-point-selector">
      <SellerIcon name="storefront" size={18} />
      <span className={frame.pointSelectorSingle} data-testid="showcase-single-point-name">
        {locations[0]!.name}
      </span>
    </div>
  );
  const filters = (showSearch || showPointChips) && (
    <div className={`${frame.showcaseFilters} ${desktop.showcaseFiltersBar}`} data-testid="showcase-filters">
      {showPointChips && (
        <div className={frame.showcasePoints} role="group" aria-label={t('showcase.pointSelectorLabel')} data-testid="showcase-point-chips">
          <button
            type="button"
            className={frame.showcaseChip}
            data-testid="point-chip-all"
            aria-pressed={effectiveLocationId === null}
            onClick={() => setSelectedLocationId(null)}
          >
            {t('showcase.allPoints', { count: pointCounts.total })}
          </button>
          {locations.map((location) => (
            <button
              key={location.id}
              type="button"
              className={frame.showcaseChip}
              data-testid={`point-chip-${location.id}`}
              aria-pressed={effectiveLocationId === location.id}
              onClick={() => setSelectedLocationId(location.id)}
            >
              {t('showcase.pointChip', { name: location.name, count: pointCounts.byLocation[location.id] ?? 0 })}
            </button>
          ))}
        </div>
      )}
      {showSearch && (
        <div data-testid="showcase-search">
          <label className={`vh ${frame.showcaseSearchLabel}`} htmlFor="showcase-search-input">{t('showcase.searchLabel')}</label>
          <div className={`${frame.showcaseSearchField} ${desktop.showcaseSearchInput}`}>
            <SellerIcon name="search" size={20} />
            <input ref={searchInput} id="showcase-search-input" type="search" value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t('showcase.searchPlaceholder')} aria-label={t('showcase.searchLabel')} />
            {searchQuery !== '' && (
              <button type="button" className={frame.showcaseClear} data-testid="showcase-search-clear"
                aria-label={t('showcase.searchClear')} onClick={() => { setSearchQuery(''); searchInput.current?.focus(); }}>✕</button>
            )}
          </div>
        </div>
      )}
      {noMatches && (
        <div className={frame.showcaseFilterEmpty} data-testid="showcase-filter-empty" role="status">
          <p>{filterEmptyText}</p>
          <button type="button" className={frame.showcaseReset} onClick={() => {
            if (hasQuery) {
              setSearchQuery('');
              searchInput.current?.focus();
            }
            setSelectedLocationId(null);
          }}>{t(hasQuery ? 'showcase.filterReset' : 'showcase.showAllPoints')}</button>
        </div>
      )}
    </div>
  );
  const empty = cards.length === 0 && data.drafts.length === 0;
  // Preview goes to the buyer page for one point and to the card's point list for several.
  const previewAction = (offerId: string | null) => {
    const offer = offerId ? data.offers.find((item) => item.id === offerId) : undefined;
    if (!offer?.buyerVisible) return undefined;
    const several = data.offers.filter((item) => item.cardId === offer.cardId).length > 1;
    return { label: t('preview.action'), onClick: () => (several ? go(`card=${offer.cardId}`) : navigate(previewHref(offer.id, '/seller'))) };
  };
  const toast = quickLayer || (bulk.toast
    ? <BulkToast toast={bulk.toast} onUndo={() => void bulk.undo()} onView={() => { bulk.dismiss(); go('actuality=1'); }} />
    : notice && notice.kind !== 'created' && (
      <Toast action={
        notice.kind === 'updated'
          ? previewAction(notice.offerId)
          : notice.kind === 'batch'
            ? { label: t('showcase.addMore'), onClick: () => { setNotice(null); if (canChooseMethod) setSourceOpen(true); else go('new=1'); } }
            : undefined
      }>{t(notice.text)}</Toast>
    ));
  const published = notice?.kind === 'created' && (
    <PublishedBanner
      text={t(notice.text)}
      onClose={() => setNotice(null)}
      onAddMore={() => go('new=1')}
      onPreview={previewAction(notice.offerId)?.onClick}
    />
  );

  const hasLocations = Boolean(data.seller && data.seller.locations.length > 0);
  const pointsOverview = hasLocations && (
    <section
      className={`${frame.livePreviewCard} ${desktop.surfaceCard}`}
      aria-label={t('points.title')}
      data-testid="showcase-points-overview"
    >
      <div className={frame.livePreviewHead}>
        <span className={frame.livePreviewHeadLabel}>
          <SellerIcon name="storefront" size={18} />
          <span>{t('points.title')}</span>
        </span>
        <Link href="/seller/points" className={frame.feedbackLink} style={{ minHeight: 44 }}>
          {t('cabinet.points')}
          <SellerIcon name="right" size={16} />
        </Link>
      </div>
      <ul className={frame.showcaseOverviewList}>
        {locations.map((location) => {
          const count = overviewPointCounts.byLocation[location.id] ?? 0;
          return (
            <li key={location.id}>
              <Link
                href={`/seller/points/${location.id}/products?from=showcase`}
                className={frame.showcaseOverviewRow}
              >
                <div className={frame.showcaseOverviewMeta}>
                  <span className={frame.showcaseOverviewName}>{location.name}</span>
                  <span className={frame.cap}>
                    {t(pluralKey('points.cards', count), { count })}
                    {location.addressText ? ` · ${location.addressText}` : ''}
                  </span>
                </div>
                <SellerIcon name="right" size={16} />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
  const showcaseSidebar = hasLocations ? (
    <>
      <SellerFeedbackSummaryBlock enabled={hasLocations} />
      {pointsOverview}
    </>
  ) : undefined;

  const viewSwitch = (
    <nav className={`${frame.seg} ${desktop.showcaseSeg}`} aria-label={t('showcase.viewSwitch')} data-testid="seller-view-switch">
      <Link href="/seller" scroll={false} onNavigate={() => setNotice(null)} aria-current={view === 'products' ? 'page' : undefined} data-testid="seller-view-products">
        {t('showcase.viewProducts')}
      </Link>
      <Link href="/seller?view=overview" scroll={false} onNavigate={() => setNotice(null)} aria-current={view === 'overview' ? 'page' : undefined} data-testid="seller-view-overview">
        {t('showcase.viewOverview')}
      </Link>
    </nav>
  );

  if (empty) {
    return screen(
      <main className={`body ${frame.list}`} style={{ gap: 24 }}>
        <DesktopSplit
          sideLabel={t('overview.summary')}
          className={desktop.showcaseSplit}
          mainClassName={`${frame.desktopListCol} ${desktop.showcaseMain}`}
          sideClassName={`${frame.desktopListCol} ${desktop.showcaseSide}`}
          main={(
            <>
              <div className={frame.empty}>
                <svg viewBox="0 0 240 180" aria-hidden="true" focusable="false"><path d="M120 150s-44-38-44-72a44 44 0 0 1 88 0c0 34-44 72-44 72z" fill="var(--brand-tint-2)" /><circle cx="120" cy="78" r="22" fill="var(--bg-sheet)" /><rect x="60" y="152" width="120" height="10" rx="5" fill="var(--bg-tint)" /></svg>
                <h2>{t('showcase.emptyTitle')}</h2>
                <p>{t('showcase.emptyText')}</p>
              </div>
              {onboardingCta}
              {published}
              <ComplaintsTask enabled={complaintsEnabled && hasLocations} />
              <TextReviews reviews={textReviews} />
            </>
          )}
          side={showcaseSidebar}
        />
      </main>,
      toast,
      hasLocations ? 'split' : 'narrow',
    );
  }

  if (view === 'overview') {
    return screen(
      <main className={`body ${frame.list}`} data-testid="seller-overview-view">
        {viewSwitch}
        <DesktopSplit
          sideLabel={t('overview.summary')}
          className={desktop.showcaseSplit}
          mainClassName={`${frame.desktopListCol} ${desktop.showcaseMain}`}
          sideClassName={`${frame.desktopListCol} ${desktop.showcaseSide}`}
          main={(
            <>
              <ul className={frame.kpiGrid} data-testid="seller-overview-kpis">
                <li className={frame.kpiCard}>
                  <span className={frame.kpiNum}>{liveVisibleCount}</span>
                  <span className={frame.kpiLabel}>{t('showcase.overviewLive')}</span>
                </li>
                <li className={frame.kpiCard}>
                  <span className={frame.kpiNum}>{dueVisibleCount}</span>
                  <span className={frame.kpiLabel}>{t('showcase.overviewDue')}</span>
                </li>
                <li className={frame.kpiCard}>
                  <span className={frame.kpiNum}>{hiddenCount}</span>
                  <span className={frame.kpiLabel}>{t('showcase.overviewHidden')}</span>
                </li>
                <li className={frame.kpiCard}>
                  <span className={frame.kpiNum}>{locations.length}</span>
                  <span className={frame.kpiLabel}>{t('showcase.overviewPoints')}</span>
                </li>
              </ul>
              <RemovalTask removed={removedCards} onOpenCard={(cardId) => go(`card=${cardId}`)} onShowRemoved={() => navigate('/seller?tab=removed')} />
              <ActualityTask due={dueCards} oneTap={oneTapCards} busy={bulk.busy} error={bulk.error} onCheck={() => go('actuality=1')} onConfirmAll={() => void bulk.confirmAll(oneTapCards.map((card) => card.cardId))} />
              <ComplaintsTask enabled={complaintsEnabled && hasLocations} />
              <TextReviews reviews={textReviews} />
              <div className={frame.acts}>
                {dueVisibleCount > 0 && (
                  <Link href="/seller?tab=due" className="btn btn-p" data-testid="overview-open-due">
                    {t('showcase.overviewOpenDue')}
                  </Link>
                )}
                <Link href="/seller" className="btn btn-o" data-testid="overview-open-products">
                  {t('showcase.overviewOpenProducts')}
                </Link>
              </div>
            </>
          )}
          side={showcaseSidebar}
        />
      </main>,
      toast,
      hasLocations ? 'split' : 'narrow',
    );
  }

  return screen(
    <main className={`body ${frame.list}`} data-testid="seller-products-view">
      {viewSwitch}
      {published}
      <RemovalTask removed={removedCards} onOpenCard={(cardId) => go(`card=${cardId}`)} onShowRemoved={() => navigate('/seller?tab=removed')} />
      <ActualityTask due={dueCards} oneTap={oneTapCards} busy={bulk.busy} error={bulk.error} onCheck={() => go('actuality=1')} onConfirmAll={() => void bulk.confirmAll(oneTapCards.map((card) => card.cardId))} />
      <ComplaintsTask enabled={complaintsEnabled && hasLocations} />
      <TextReviews reviews={textReviews} />
      <nav className={frame.statusFilterStrip} aria-label={t('showcase.filterStatus')} data-testid="showcase-status-filters">
        <Link href="/seller" scroll={false} onNavigate={() => setNotice(null)} aria-current={shownTab === 'all' ? 'page' : undefined} data-testid="showcase-filter-all">
          {t('showcase.filterAll')} · {liveCards.length + data.drafts.length}
        </Link>
        <Link href="/seller?tab=due" scroll={false} onNavigate={() => setNotice(null)} aria-current={shownTab === 'due' ? 'page' : undefined} data-testid="showcase-filter-due">
          {t('showcase.filterDue')}{dueVisibleCount > 0 ? ` · ${dueVisibleCount}` : ''}
        </Link>
        <Link href="/seller?tab=live" scroll={false} onNavigate={() => setNotice(null)} aria-current={shownTab === 'live' ? 'page' : undefined} data-testid="showcase-filter-live">
          {t('showcase.filterLive')} · {liveVisibleCount}
        </Link>
        <Link href="/seller?tab=hidden" scroll={false} onNavigate={() => setNotice(null)} aria-current={shownTab === 'hidden' ? 'page' : undefined} data-testid="showcase-filter-hidden">
          {t('showcase.filterHidden')}{hiddenCount > 0 ? ` · ${hiddenCount}` : ''}
        </Link>
        {data.drafts.length > 0 && (
          <Link href="/seller?tab=drafts" scroll={false} onNavigate={() => setNotice(null)} aria-current={shownTab === 'drafts' ? 'page' : undefined}>
            {t('showcase.tabDrafts', { count: data.drafts.length })}
          </Link>
        )}
        {removedCards.length > 0 && (
          <Link href="/seller?tab=removed" scroll={false} onNavigate={() => setNotice(null)} aria-current={shownTab === 'removed' ? 'page' : undefined} data-testid="showcase-tab-removed">
            {t('showcase.tabRemoved', { count: removedCards.length })}
          </Link>
        )}
        {archivedCards.length > 0 && (
          <Link href="/seller/archive?from=showcase" scroll={false} onNavigate={() => setNotice(null)} data-testid="showcase-archive-chip">
            {t('archive.chip', { count: archivedCards.length })}
          </Link>
        )}
      </nav>
      {singlePointBar}
      {filters}
      {tabEntries.length === 0 && (
        <div className={frame.showcaseFilterEmpty} role="status" data-testid="showcase-tab-empty">
          <p>{shownTab === 'drafts' ? t('showcase.draftsEmpty') : t('showcase.filterEmptyStatus')}</p>
          {shownTab !== 'all' && (
            <Link href="/seller" scroll={false} className={frame.showcaseReset}>
              {t('showcase.showAllCards')}
            </Link>
          )}
        </div>
      )}
      {filteredEntries.length > 0 && (
        <div className={desktop.showcaseList}>
          {filteredEntries.map((entry) => entry.kind === 'card'
            ? <CardRow key={entry.card.cardId} card={entry.card} quickActions={quickActions} onOpen={() => go(`card=${entry.card.cardId}`)} onAddPhoto={() => go(`edit=${entry.card.cardId}&focus=photos`)} />
            : <DraftRow key={entry.draft.id} draft={entry.draft} onOpen={() => go(`draft=${entry.draft.id}`)} />)}
        </div>
      )}
    </main>,
    toast,
    'wide',
  );
}

function isOverlayOpen(params: URLSearchParams, cards: SellerCard[], drafts: OfferDraftView[]) {
  if (params.get('actuality') === '1') return true;
  if (params.get('new') === '1') return true;
  if (drafts.some((draft) => draft.id === params.get('draft'))) return true;
  return Boolean(findCard(cards, params.get('edit')) || findCard(cards, params.get('point')) || findCard(cards, params.get('card')));
}

function priceLine(card: SellerCard, t: ReturnType<typeof useSellerI18n>['t']) {
  const amount = card.commonPrice ?? card.lowestPrice;
  if (amount) {
    const unit = card.lead.price?.unit;
    const text = `${formatAmount(amount)} ₸`;
    return <div className={frame.price}>{card.commonPrice ? text : t('showcase.priceFrom', { price: text })}{unit ? <small> / {unit}</small> : null}</div>;
  }
  const wholesale = card.lead.wholesale;
  if (!wholesale) return null;
  return <div className={frame.price}>{formatAmount(wholesale.amount)} ₸<small>{wholesale.unit ? ` / ${wholesale.unit}` : ''} · {t('offer.wholesaleTag')}</small></div>;
}

// S01: the same freshness pill the buyer sees (D2 scale); the badge reads only these two fields.
function badgeOffer(actuality: NonNullable<SellerCard['actuality']>): SearchOffer {
  return { actuality: { days: actuality.days, ageing: actuality.days >= 2 }, lastConfirmedAt: actuality.lastConfirmedAt } as SearchOffer;
}

// S01: «3 точки · Павильон 12, Лоток 4» — the count and the names of the card's points.
function pointsLine(card: SellerCard, t: ReturnType<typeof useSellerI18n>['t']) {
  const points = card.offers.length;
  return `${t(pluralKey('showcase.points', points), { count: points })} · ${card.offers.map((offer) => offer.location.name).join(', ')}`;
}

// seller-ai-text-real-parser §19: a card's look follows its current state only — every card on the showcase now has the
// same subtle violet style and «✓ Опубликовано · На витрине»; switched off, hidden or removed cards never claim it.
export function isOnShowcase(card: SellerCard): boolean {
  return Boolean(card.live && !card.removal && card.actuality?.stage !== 'hidden' && !card.actuality?.archived);
}

export function CardRow({ card, onOpen, onAddPhoto, quickActions }: { card: SellerCard; onOpen: () => void; onAddPhoto: () => void; quickActions?: QuickCardActions }) {
  const { t } = useSellerI18n();
  const lead = card.lead;
  const cover = lead.photos?.[0];
  const missing: MessageKey[] = [];
  if (!cover) missing.push('showcase.noPhoto');
  if (!lead.sellerComment) missing.push('showcase.noComment');
  const hidden = card.actuality?.stage === 'hidden';
  const muted = !card.removal && (hidden || !card.live);
  return (
    <article className={`${frame.card}${isOnShowcase(card) ? ` ${frame.pub} pub` : ''}${muted ? ` ${frame.cardMuted}` : ''}${card.removal ? ` ${frame.cardRemoved}` : ''} ${desktop.showcaseCard}`}
      aria-labelledby={`card-${card.cardId}`} data-testid={`seller-card-${card.cardId}`}
      data-state={isOnShowcase(card) ? 'published' : 'other'}
      data-muted={muted ? 'true' : undefined}
      data-removed={card.removal ? 'true' : undefined}>
      <button type="button" className={`${frame.row} rowbtn ${desktop.showcaseRowBtn}`} onClick={onOpen} aria-labelledby={`card-${card.cardId}`}>
        <Thumb photoUrl={cover ? photoUrl(cover.id, 'thumb') : null} size={72} radius={6} />
        <div className={`${frame.info} ${desktop.showcaseInfo}`}>
          <div className={`${frame.title} ${desktop.showcaseTitle}`} id={`card-${card.cardId}`}>{lead.product.name}{lead.packLabel ? ` · ${lead.packLabel}` : ''}</div>
          <div className={desktop.showcasePriceSlot}>{priceLine(card, t)}</div>
          <p className={`${frame.cap} ${desktop.showcasePointsCap}`}>{pointsLine(card, t)}</p>
        </div>
        <span className={`${frame.chev} i-right`}><SellerIcon name="right" /></span>
      </button>
      {!cover && (
        <button type="button" className="photo-shortcut" onClick={onAddPhoto} aria-label={`${t('source.photos')}: ${lead.product.name}`}>
          <SellerIcon name="plus" />
        </button>
      )}
      {card.removal ? (
        <div className={`${frame.removal} ${desktop.showcaseNoteSpan}`} role="status">
          <SellerIcon name="shield" />
          <p><b>{t('removal.status')}</b>. {t('removal.rowHint', { reason: t(`removal.short.${card.removal.reason}`) })}</p>
        </div>
      ) : (
        <div className={`${frame.foot} ${desktop.showcaseStatusCol}`}>
          <div className={frame.states}>
            {hidden ? (
              <span className={`${frame.state} ${frame.stateWarn}`}><SellerIcon name="eyeOff" />{t('actuality.needConfirm')}</span>
            ) : card.live ? (
              <>
                <span className={`${frame.state} ${frame.stateOk}`} data-testid="status-published"><SellerIcon name="checkCircle" />{t('showcase.statusPublished')}</span>
                {card.actuality?.due && <span className={`${frame.state} ${frame.stateWarn}`}><SellerIcon name="clock" />{t('actuality.confirmDue')}</span>}
              </>
            ) : <span className={frame.state}><SellerIcon name="pause" />{t('showcase.statusOff')}</span>}
          </div>
          {card.actuality && <ConfirmationBadge offer={badgeOffer(card.actuality)} className={frame.badge} />}
        </div>
      )}
      {hidden && !card.removal && (
        <p className={`${frame.cap} ${desktop.showcaseNoteSpan}`}>{t('actuality.hiddenFor', { days: daysLabel(card.actuality!.days, t) })} · {t('showcase.statusHiddenAction')}</p>
      )}
      {!card.live && !hidden && !card.removal && (
        <p className={`${frame.cap} ${desktop.showcaseNoteSpan}`}>{t('showcase.statusOffAction')}</p>
      )}
      {missing.length > 0 && (
        <p className={`${frame.cap} ${desktop.showcaseNoteSpan}`}>{missing.map((key) => t(key)).join(' · ')}. {t('showcase.incomplete')}</p>
      )}
      {quickActions && !card.removal && (
        (card.offers.length === 1 && (canQuickDeactivate(lead, card.removal) || (lead.status === 'inactive' && lead.price !== null)))
        || Boolean(card.actuality?.due)
      ) && (
        <div className={`${frame.quickActions} ${desktop.showcaseQuickActions}`}>
          {card.actuality?.due && (
            <button type="button" className="act" data-testid="quick-confirm" disabled={quickActions.busy} onClick={() => void quickActions.confirmCard(card)}>
              <SellerIcon name="check" size={16} />{t('showcase.confirmCard')}
            </button>
          )}
          {card.offers.length === 1 && canQuickEditPrice(lead, card.removal) && (
            <button type="button" className="act" data-testid="quick-price-open" aria-haspopup="dialog" disabled={quickActions.busy} onClick={() => quickActions.openPrice(lead)}>
              <SellerIcon name="price-list" size={16} />{t('quickPrice.action')}
            </button>
          )}
          {card.offers.length === 1 && canQuickDeactivate(lead, card.removal) && (
            <button type="button" className="act" data-testid="quick-deactivate" disabled={quickActions.busy} onClick={() => void quickActions.deactivate(lead)}>
              <SellerIcon name="pause" size={16} />{t('offerManage.disable')}
            </button>
          )}
          {card.offers.length === 1 && lead.status === 'inactive' && lead.price !== null && (
            <button type="button" className="act" data-testid="quick-activate" disabled={quickActions.busy} onClick={() => void quickActions.activate(lead)}>
              <SellerIcon name="checkCircle" size={16} />{t('switchOn.return')}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export function DraftRow({ draft, onOpen }: { draft: OfferDraftView; onOpen: () => void }) {
  const { t } = useSellerI18n();
  const missing = missingDraftFields(draft.payload);
  const cover = draft.payload.photoIds[0];
  return (
    <article className={`${frame.card} ${desktop.showcaseCard}`} aria-labelledby={`draft-${draft.id}`} data-testid={`seller-draft-${draft.id}`}>
      <button type="button" className={`${frame.row} rowbtn ${desktop.showcaseRowBtn}`} onClick={onOpen} aria-labelledby={`draft-${draft.id}`}>
        <Thumb photoUrl={cover ? photoUrl(cover, 'thumb') : null} size={72} radius={6} />
        <div className={`${frame.info} ${desktop.showcaseInfo}`}>
          <div className={`${frame.title} ${desktop.showcaseTitle}`} id={`draft-${draft.id}`}>{draft.payload.title.trim() || t('showcase.draftUntitled')}</div>
          <p className={`${frame.cap} ${desktop.showcasePointsCap}`}>{t('showcase.statusDraft')}</p>
        </div>
        <span className={`${frame.chev} i-right`}><SellerIcon name="right" /></span>
      </button>
      <div className={`${frame.foot} ${desktop.showcaseStatusCol}`}>
        <span className={`${frame.state}${missing.length > 0 ? '' : ` ${frame.stateOk}`}`}>
          <SellerIcon name={missing.length > 0 ? 'alert' : 'checkCircle'} />
          {missing.length > 0 ? t('showcase.missing', { fields: missing.map((key) => t(key)).join(', ') }) : t('showcase.draftReady')}
        </span>
      </div>
    </article>
  );
}

function SourceSheet({ methods, onClose, onSelect }: {
  methods: readonly SellerInputMethod[];
  onClose: () => void;
  onSelect: (method: SellerInputMethod) => void;
}) {
  const { t } = useSellerI18n();
  return (
    <Sheet title={t('source.addTitle')} onClose={onClose} closeLabel={t('showcase.closeNotice')}>
      <div className={frame.sourceList}>
        <InputMethodCards methods={methods} onSelect={onSelect} testIds={{
          manual: 'source-manual-input',
          batch: 'source-batch-input',
          text: 'source-text-input',
          voice: 'source-voice-input',
          photo: 'source-photo-input',
          'price-list': 'source-price-list',
        }} />
      </div>
    </Sheet>
  );
}

export function PublishedBanner({ text, onClose, onAddMore, onPreview }: {
  text: string;
  onClose: () => void;
  onAddMore: () => void;
  onPreview?: () => void;
}) {
  const { t } = useSellerI18n();
  return (
    <div className={frame.publishedBanner} role="status" data-testid="published-banner">
      <div className={frame.publishedHeader}>
        <SellerIcon name="checkCircle" size={20} />
        <p>{text}</p>
        <button type="button" className={`ib ${frame.publishedClose}`} aria-label={t('showcase.closeNotice')} onClick={onClose}>
          <SellerIcon name="close" size={20} />
        </button>
      </div>
      <div className={frame.publishedActions}>
        <button type="button" className={`btn btn-p ${frame.publishedAction}`} data-testid="published-add-more" onClick={onAddMore}>
          {t('showcase.addMore')}
        </button>
        {onPreview && (
          <button type="button" className={`btn btn-g ${frame.publishedAction}`} onClick={onPreview}>{t('preview.action')}</button>
        )}
      </div>
    </div>
  );
}

// The editor and the card screen, opened from the address: `new=1`, `draft=`, `edit=`, `point=`, `card=`; `from=` a
// proposed ChangeSet when the Seller returns from the review page.
function Overlays({ cards, dueCards, oneTapCards, bulk, drafts, seller, commentTranslationEnabled, override, back, externalNotice, quickActions, quickLayer, onClose, onSaved, onConfirmAll, onRefresh, onReload, go }: {
  cards: SellerCard[];
  dueCards: SellerCard[];
  oneTapCards: SellerCard[];
  bulk: { busy: boolean; error: boolean };
  drafts: OfferDraftView[];
  seller: SellerView | null;
  commentTranslationEnabled: boolean;
  override: { key: string; initial: CardEditorInitial } | null;
  back: string | null;
  externalNotice: string | null;
  quickActions: QuickCardActions;
  quickLayer: React.ReactNode;
  onClose: () => void;
  onSaved: (kind: 'draftSaved' | 'draftDeleted') => void;
  onConfirmAll: () => Promise<void>;
  onRefresh: () => void;
  onReload: (values: CardValues, photoIds: string[]) => void;
  go: (query: string) => void;
}) {
  const params = useSearchParams();
  const from = params.get('from');
  const initialFocus = params.get('focus') === 'photos' ? 'photos' : undefined;
  const creating = params.get('new') === '1';
  const atPoint = creating ? params.get('at') : null;
  const draft = drafts.find((item) => item.id === params.get('draft')) ?? null;
  const editCard = findCard(cards, params.get('edit'));
  const pointId = params.get('point');
  const pointCard = findCard(cards, pointId);
  const pointOffer = pointCard?.offers.find((offer) => offer.id === pointId);
  const screenCard = findCard(cards, params.get('card'));
  const [restored, setRestored] = useState<{ from: string; initial: CardEditorInitial | null } | null>(null);

  const mode: CardEditorMode | null = creating ? { kind: 'create', draft: null }
    : draft ? { kind: 'create', draft }
      : editCard ? { kind: 'edit', card: editCard }
        : pointCard && pointOffer ? { kind: 'point', card: pointCard, offer: pointOffer } : null;
  const modeCard = mode && mode.kind !== 'create' ? mode.card : null;

  useEffect(() => {
    if (!from || !mode) return;
    let alive = true;
    void (async () => {
      let initial: CardEditorInitial | null = null;
      try {
        const response = await fetch(`/api/seller/change-sets/${encodeURIComponent(from)}`, { cache: 'no-store' });
        const data = response.ok ? await response.json() as { changeSet?: SellerChangeSetView } : {};
        if (data.changeSet?.status === 'proposed') {
          const byLocation = new Map((modeCard?.offers ?? []).map((offer) => [offer.location.id, offer.id]));
          initial = valuesFromChangeSet(data.changeSet, byLocation);
        }
      } catch {
        // An unreadable proposal opens the editor with its usual values.
      }
      if (alive) setRestored({ from, initial });
    })();
    return () => { alive = false; };
    // The proposal is read once per `from`; the card itself may refresh underneath.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, Boolean(mode)]);

  if (mode) {
    if (from && restored?.from !== from) return null;
    const initial = override?.initial ?? (from ? restored?.initial ?? undefined : undefined);
    const reopen = creating ? (atPoint ? `new=1&at=${atPoint}` : 'new=1') : draft ? `draft=${draft.id}` : editCard ? `edit=${editCard.cardId}` : `point=${pointId}`;
    return (
      <CardEditor
        key={`${reopen}:${from ?? ''}:${override?.key ?? ''}`}
        mode={mode}
        seller={seller}
        initial={initial}
        initialFocus={initialFocus}
        initialPointId={atPoint}
        reopen={reopen}
        back={back}
        commentTranslationEnabled={commentTranslationEnabled}
        onClose={onClose}
        onSaved={onSaved}
        onReload={onReload}
      />
    );
  }
  if (screenCard) return <CardScreen card={screenCard} seller={seller} back={back} onClose={onClose} go={go} onRefresh={onRefresh} quickActions={quickActions} quickLayer={quickLayer} />;
  if (params.get('actuality') === '1') return <ActualityScreen due={dueCards} oneTap={oneTapCards} bulk={bulk} onClose={onClose} onConfirmAll={onConfirmAll} onRefresh={onRefresh} go={go} externalNotice={externalNotice} />;
  return null;
}

// AI-S15 · Card · Removed by operator: the reason in plain words, no on/off switches; the only way back is to fix
// the card and publish it again (operator-post-check §2 «Seller side»).
function RemovedCardScreen({ card, title, backQuery, onClose, go }: { card: SellerCard; title: string; backQuery: string; onClose: () => void; go: (query: string) => void }) {
  const { locale, t } = useSellerI18n();
  const removal = card.removal!;
  const cover = card.lead.photos?.[0];
  const date = new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-KZ', { day: 'numeric', month: 'long' }).format(new Date(removal.removedAt));
  return (
    <Phone>
      <Bar title={title} onBack={onClose} />
      <main className={`body ${frame.list}`}>
        <div className={`img${cover ? '' : ' fb'}`} style={{ height: 150, borderRadius: 10, opacity: 0.6, flex: 'none' }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- owner-only photo route */}
          {cover ? <img src={photoUrl(cover.id, 'display')} alt="" /> : <Ic name="logo" />}
        </div>
        <span className={`${frame.pointBadge} ${frame.detailBadgeErr}`}><SellerIcon name="eyeOff" size={14} />{t('removal.status')}</span>
        <div className={frame.confirmCard}>
          <h2 className={frame.sourceSectionLabel} style={{ margin: 0 }}>{t('removal.why')}</h2>
          <p className="t" style={{ margin: 0 }}>{t(`removal.text.${removal.reason}`)} {t('removal.hidden')}</p>
          {removal.comment && <p className="t" style={{ margin: 0 }}>{t('removal.comment', { comment: removal.comment })}</p>}
          <p className={frame.cap}>{t('removal.removedOn', { date })}</p>
        </div>
        <p className={frame.cap}>{t('removal.hint')}</p>
      </main>
      <div className="foot">
        <button type="button" className="btn btn-p lg w" onClick={() => go(`edit=${card.cardId}${backQuery}`)}>{t('removal.fix')}</button>
      </div>
    </Phone>
  );
}

// AI-S15 / E6 · Card: one point — photo, status, price and actions (Published / Off); several points — every point with
// its price and state (Points); change everywhere, in one point, or switch a point on or off.
function CardScreen({ card, seller, back, onClose, go, onRefresh, quickActions, quickLayer }: { card: SellerCard; seller: SellerView | null; back: string | null; onClose: () => void; go: (query: string) => void; onRefresh: () => void; quickActions: QuickCardActions; quickLayer: React.ReactNode }) {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const cardBack = safeSellerBack(back);
  const backQuery = cardBack === '/seller' ? '' : `&back=${encodeURIComponent(cardBack)}`;
  const reconfirm = useReconfirm();
  const [reconfirmed, setReconfirmed] = useState(false);
  useEffect(() => {
    if (!reconfirmed) return;
    const timer = window.setTimeout(() => setReconfirmed(false), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [reconfirmed]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState(false);
  // seller-card-point-link: one of the card's points opens for editing over the card screen.
  const [editingPoint, setEditingPoint] = useState<string | null>(null);
  const [pointReturn, setPointReturn] = useState<{ focusKey: string; n: number } | null>(null);
  const [pointSaved, setPointSaved] = useState(false);
  useEffect(() => {
    if (!pointSaved) return;
    const timer = window.setTimeout(() => setPointSaved(false), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [pointSaved]);
  useEffect(() => {
    if (!editingPoint && pointReturn) focusPointEditLabel(pointReturn.focusKey);
  }, [editingPoint, pointReturn]);

  function editPoint(locationId: string, focusKey: string) {
    setPointReturn((current) => ({ focusKey, n: (current?.n ?? 0) + 1 }));
    setEditingPoint(locationId);
  }

  async function reviewActivation(offer: SellerOfferView) {
    setBusyId(offer.id);
    setError(false);
    try {
      const response = await fetch(`/api/seller/offers/${offer.id}/change-sets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'activate_offer' }),
      });
      const result = await response.json() as { changeSet?: SellerChangeSetView };
      if (!response.ok || !result.changeSet) throw new Error('toggle');
      router.push(`/seller/change-sets/${result.changeSet.id}?${new URLSearchParams({ back: cardBack, offer: offer.id }).toString()}`);
    } catch {
      setError(true);
      setBusyId(null);
    }
  }

  const lead = card.lead;
  const cover = lead.photos?.[0];
  const title = `${lead.product.name}${lead.packLabel ? ` · ${lead.packLabel}` : ''}`;
  const bothPrices = lead.price !== null && lead.wholesale !== null;
  // the amount with «₸» never breaks; the unit follows by words (large text)
  const priceParts = (offer: SellerOfferView) => offer.price
    ? <><span style={{ whiteSpace: 'nowrap' }}>{formatAmount(offer.price.amount)} ₸</span>{offer.price.unit ? ` / ${offer.price.unit}` : ''}</>
    : offer.wholesale
      ? <><span style={{ whiteSpace: 'nowrap' }}>{formatAmount(offer.wholesale.amount)} ₸</span>{offer.wholesale.unit ? ` / ${offer.wholesale.unit}` : ''} · {t('offer.wholesaleTag')}</>
      : null;
  const badge = (offer: SellerOfferView) => offer.status === 'active'
    ? <span className={`${frame.pointBadge} ${frame.detailBadgeOk}`}><SellerIcon name="check" size={14} />{t('showcase.statusLive')}{!offer.buyerVisible ? ` · ${t('offers.hidden')}` : ''}</span>
    : <span className={`${frame.pointBadge} ${frame.detailBadgeMuted}`}><SellerIcon name="pause" size={14} />{t('showcase.statusOff')}</span>;
  const errorBanner = error && (
    <div className={`${frame.notice} ${frame.noticeErr}`} role="alert"><SellerIcon name="alert" size={20} /><p>{t('offers.actionError')}</p></div>
  );

  if (card.removal) return <RemovedCardScreen card={card} title={title} backQuery={backQuery} onClose={onClose} go={go} />;

  // offer-actuality (S15): the task badge or the hidden / archived state, and «Подтвердить актуальность».
  const actuality = card.actuality;
  const actualityStatus = actuality && (actuality.archived ? (
    <>
      <span className={`${frame.pointBadge} ${frame.detailBadgeMuted}`}><SellerIcon name="clock" size={14} />{t('archive.status')}</span>
      <p className={frame.cap}>{t('archive.since', { date: new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-KZ', { day: 'numeric', month: 'long' }).format(new Date(actuality.lastConfirmedAt)) })}</p>
    </>
  ) : actuality.stage === 'hidden' ? (
    <>
      <span className={`${frame.pointBadge} ${frame.pointBadgeWarn}`}><SellerIcon name="eyeOff" size={14} />{t('actuality.needConfirm')}</span>
      <p className={frame.cap}>{t('actuality.hiddenFor', { days: daysLabel(actuality.days, t) })}</p>
    </>
  ) : actuality.due ? <span className={`${frame.pointBadge} ${frame.pointBadgeWarn}`}><SellerIcon name="clock" size={14} />{t('actuality.confirmDue')}</span> : null);
  async function confirmActuality() {
    if (await reconfirm.confirm([card.cardId])) {
      setReconfirmed(true);
      onRefresh();
    }
  }
  const reconfirmError = reconfirm.error && (
    <div className={`${frame.notice} ${frame.noticeErr}`} role="alert"><SellerIcon name="alert" size={20} /><p>{t('actuality.confirmError')}</p></div>
  );
  const reconfirmToast = reconfirmed && <Toast>{t('actuality.confirmed')}</Toast>;

  if (card.offers.length === 1) {
    const offer = card.offers[0]!;
    const off = offer.status !== 'active';
    return (
      <Phone>
        <Bar title={title} onBack={onClose} />
        <main className={`body ${frame.list}`}>
          <div className={`img${cover ? '' : ' fb'}`} style={{ height: 170, borderRadius: 10, opacity: off ? 0.55 : undefined, flex: 'none' }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- owner-only photo route */}
            {cover ? <img src={photoUrl(cover.id, 'display')} alt="" /> : <Ic name="logo" />}
            <FreshPlaque card={card} />
          </div>
          {actuality?.archived || actuality?.stage === 'hidden'
            // Hidden or archived: the actuality state replaces «На витрине» (buyers do not see the card).
            ? actualityStatus
            : <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{badge(offer)}{actuality?.due && actualityStatus}</div>}
          {offer.price ? (
            <div><span className="pr-lg">{formatAmount(offer.price.amount)} ₸</span>{offer.price.unit && <> <span className="c2">/ {offer.price.unit}</span></>}</div>
          ) : offer.wholesale ? (
            <WholesaleLine offer={{ wholesale: { amount: offer.wholesale.amount, currency: 'KZT', unit: offer.wholesale.unit ?? null, batch: offer.wholesale.batch }, price: null, ...(offer.packLabel ? { pack: offer.packLabel } : {}) }} size="lg" />
          ) : null}
          <p className={frame.cap}>{offer.location.name}</p>
          {errorBanner}
          {reconfirmError}
          {off ? (
            <>
              <div className={frame.sourceNotice}><SellerIcon name="alert" size={18} /><p>{t('cardScreen.offText')}</p></div>
              <button type="button" className="btn btn-p lg w" onClick={() => void reviewActivation(offer)} disabled={busyId !== null || quickActions.busy}><SellerIcon name="power" size={18} className="sm" />{t('offerManage.enable')}</button>
              <button type="button" className="btn btn-o w" onClick={() => go(`edit=${card.cardId}${backQuery}`)}><SellerIcon name="pencil" size={18} />{t('cardScreen.edit')}</button>
            </>
          ) : (
            <div className={`card ${frame.detailActions}`}>
              <button type="button" className={`li ${frame.detailActionRow}`} onClick={() => void confirmActuality()} disabled={reconfirm.busy}>
                <SellerIcon name="checkCircle" size={20} /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t(bothPrices ? 'actuality.confirmBoth' : 'actuality.confirm')}</div></div>
              </button>
              {canQuickEditPrice(offer, card.removal) && (
                <button type="button" className={`li ${frame.detailActionRow}`} data-testid="quick-price-open" aria-haspopup="dialog" disabled={quickActions.busy} onClick={() => quickActions.openPrice(offer)}>
                  <SellerIcon name="price-list" size={20} /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t('quickPrice.action')}</div></div>
                </button>
              )}
              <button type="button" className={`li ${frame.detailActionRow}`} onClick={() => go(`edit=${card.cardId}${backQuery}`)}>
                <SellerIcon name="pencil" size={20} /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t('cardScreen.edit')}</div></div>
              </button>
              {/* post-publication-buyer-preview §3.2 (1): the real buyer page, only while buyers can see the Offer */}
              {offer.buyerVisible && (
                <Link href={previewHref(offer.id, `/seller?card=${card.cardId}`)} className={`li ${frame.detailActionRow}`} data-testid="preview-action">
                  <SellerIcon name="eye" size={20} className="c2" /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t('preview.action')}</div></div>
                </Link>
              )}
              <button type="button" className={`li ${frame.detailActionRow}`} data-testid="quick-deactivate" onClick={() => void quickActions.deactivate(offer)} disabled={quickActions.busy}>
                <SellerIcon name="pause" size={20} className="c2" /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t('offerManage.disable')}</div><p className={frame.sourceHint}>{t('cardScreen.disableHint')}</p></div>
              </button>
            </div>
          )}
        </main>
        {quickLayer || reconfirmToast}
      </Phone>
    );
  }

  if (editingPoint) {
    return (
      <SellerTradingPoints
        seller={seller}
        onSellerChange={() => onRefresh()}
        editLocationId={editingPoint}
        onClose={(result) => {
          setEditingPoint(null);
          if (result === 'saved') { setPointSaved(true); onRefresh(); }
        }}
      />
    );
  }

  return (
    <Phone>
      <Bar title={title} onBack={onClose} />
      <main className={`body ${frame.list}`}>
        <div className={`img${cover ? '' : ' fb'}`} style={{ height: 76, borderRadius: 10, flex: 'none' }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- owner-only photo route */}
          {cover ? <img src={photoUrl(cover.id, 'display')} alt="" /> : <Ic name="logo" />}
          <FreshPlaque card={card} />
        </div>
        {actualityStatus}
        {actuality && (
          <button type="button" className="btn btn-p lg w" onClick={() => void confirmActuality()} disabled={reconfirm.busy}>
            <SellerIcon name="check" size={20} />{t(bothPrices ? 'actuality.confirmBoth' : 'actuality.confirm')}
          </button>
        )}
        <button type="button" className="btn btn-o w" onClick={() => go(`edit=${card.cardId}${backQuery}`)}>
          <SellerIcon name="pencil" size={18} /><span>{t('cardScreen.editAll')}</span>
        </button>
        {errorBanner}
        {reconfirmError}
        <h2 className={frame.sourceSectionLabel} style={{ margin: 0 }}>{t('cardScreen.inPoints', { count: card.offers.length })}</h2>
        {card.offers.map((offer) => (
          <div key={offer.id} className={`card ${frame.detailPointCard}`}>
            {/* large text: the header wraps (the badge goes under the name), the name breaks by words, the amount is never broken */}
            <div className={frame.detailPointHead}>
              <div className={frame.editPointMain}>
                <div className={frame.sourceTitle}>{offer.location.name}</div>
                <p className={`${frame.cap} num`}>{priceParts(offer)}{offer.priceOwn ? ` · ${t('cardScreen.own')}` : ''}</p>
              </div>
              <span style={{ flex: 'none' }}>{badge(offer)}</span>
              <PointEditLabel label={t('points.editNamed', { name: offer.location.name })} focusKey={`card:${offer.id}`} onClick={() => editPoint(offer.location.id, `card:${offer.id}`)} />
            </div>
            {!offer.buyerVisible && <p className={frame.cap} data-testid="preview-unavailable">{t('preview.notShown')}</p>}
            {/* post-publication-buyer-preview §3.2 (2): a compact stack of quiet actions, 44 px targets edge to edge */}
            <div className={frame.detailPointActs}>
              {offer.price !== null && (
                <button type="button" className="act" disabled={quickActions.busy || busyId !== null}
                  aria-haspopup={offer.status === 'active' ? 'dialog' : undefined}
                  data-testid={offer.status === 'active' ? 'quick-price-open' : undefined}
                  onClick={() => canQuickEditPrice(offer, card.removal) ? quickActions.openPrice(offer) : go(`point=${offer.id}${backQuery}`)}>
                  <Ic name="pencilpart" className="sm" /><span>{t('cardScreen.editPoint')}</span>
                </button>
              )}
              {offer.buyerVisible && (
                <Link href={previewHref(offer.id, `/seller?card=${card.cardId}`)} className="act" data-testid="preview-action"><SellerIcon name="eye" size={18} className="sm" /><span>{t('preview.action')}</span></Link>
              )}
              <button type="button" className="act" data-testid={offer.status === 'active' ? 'quick-deactivate' : undefined}
                onClick={() => void (offer.status === 'active' ? quickActions.deactivate(offer) : reviewActivation(offer))} disabled={busyId !== null || quickActions.busy}>
                <span>{offer.status === 'active' ? t('offerManage.disable') : t('offerManage.enable')}</span>
              </button>
            </div>
          </div>
        ))}
      </main>
      {quickLayer || (pointSaved && <Toast>{t('points.saved')}</Toast>)}
    </Phone>
  );
}

// seller-ai-text-real-parser §16: the Seller's list reviews of the last 24 hours, each linked to its own submission, so
// skipped items and notices stay reachable after leaving the review screen. Re-read whenever the showcase re-reads.
function useTextReviews(enabled: boolean, data: unknown) {
  const [reviews, setReviews] = useState<SellerTextSubmissionSummary[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void (async () => {
      try {
        const response = await fetch('/api/seller/text-input', { cache: 'no-store' });
        if (!response.ok) return;
        const { submissions } = await response.json() as { submissions: SellerTextSubmissionSummary[] };
        if (alive) setReviews(submissions);
      } catch {
        // The showcase works without the list; the drafts themselves are shown as usual.
      }
    })();
    return () => { alive = false; };
  }, [enabled, data]);
  return enabled ? reviews : [];
}

function TextReviews({ reviews }: { reviews: SellerTextSubmissionSummary[] }) {
  const { locale, t } = useSellerI18n();
  if (reviews.length === 0) return null;
  const time = new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-KZ', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <section className="card p16" style={{ gap: 6 }} data-testid="text-reviews">
      <div className="ov">{t('textInput.recentTitle')}</div>
      {reviews.map((review) => (
        <Link key={review.inputId} href={`/seller/text-input/review?input=${review.inputId}`} className="act" data-testid={`text-review-link-${review.inputId}`}>
          <SellerIcon name="right" size={18} className="sm" />
          <span>{t('textInput.recentItem', { time: time.format(new Date(review.createdAt)), drafts: review.drafts, skipped: review.skipped })}</span>
        </Link>
      ))}
    </section>
  );
}
