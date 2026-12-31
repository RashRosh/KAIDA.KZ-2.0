'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { SellerOfferView } from '../../../modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '../../../modules/offers/drafts/offer-draft.contract';
import { previewHref } from '../../../modules/offers/preview/preview-link';
import { Bar, LoadError, LoginRequired, Phone, SkeletonRows } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { groupCards } from './card-model';
import { CardRow, DraftRow, PublishedBanner } from './SellerShowcase';
import { AddProductsSheet } from './SellerTradingPoints';
import { availableSellerInputMethods } from './input-hub';

type Point = { id: string; name: string; addressText: string };
type State =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; point: Point; offers: SellerOfferView[]; drafts: OfferDraftView[]; total: number };

// UI-22-02: preserve the seller's real origin (?from=showcase vs ?from=points), falling back safely to /seller/points.
export function resolvePointProductsOrigin(fromParam: string | null): {
  backHref: '/seller' | '/seller/points';
  backLabelKey: 'pointProducts.backShowcase' | 'pointProducts.back';
  navActive: 'showcase' | 'points';
  fromQuery: string;
} {
  if (fromParam === 'showcase') {
    return {
      backHref: '/seller',
      backLabelKey: 'pointProducts.backShowcase',
      navActive: 'showcase',
      fromQuery: '?from=showcase',
    };
  }
  return {
    backHref: '/seller/points',
    backLabelKey: 'pointProducts.back',
    navActive: 'points',
    fromQuery: fromParam === 'points' ? '?from=points' : '',
  };
}

// seller-ai-text-real-parser §21 / E2 S22: «Товары точки» — the cards and drafts of ONE point, published and drafts
// told apart exactly as on «Моя витрина», with «Добавить товары» for this point. Back leads to the true origin;
// a card or draft opened from here comes back here.
export function SellerPointProducts({ pointId, textInputEnabled, voiceInputEnabled = false, photoInputEnabled = false }: { pointId: string; textInputEnabled: boolean; voiceInputEnabled?: boolean; photoInputEnabled?: boolean }) {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [published, setPublished] = useState<{ offerId: string | null } | null>(null);
  const origin = resolvePointProductsOrigin(params.get('from'));
  const basePointPath = `/seller/points/${pointId}/products`;
  const pointPath = `${basePointPath}${origin.fromQuery}`;
  const back = encodeURIComponent(pointPath);
  const newCardHref = `/seller?new=1&at=${pointId}&back=${back}`;
  const methods = availableSellerInputMethods(textInputEnabled, { voiceInputEnabled, photoInputEnabled });
  const canChooseMethod = methods.length > 1;

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(`/api/seller/points/${pointId}/products?locale=${locale}`, { cache: 'no-store' });
        if (!alive) return;
        if (response.status === 401) { setState({ kind: 'anonymous' }); return; }
        if (response.status === 404 || response.status === 409) { setState({ kind: 'missing' }); return; }
        if (!response.ok) throw new Error('products');
        const data = await response.json() as { point: Point; offers: SellerOfferView[]; drafts: OfferDraftView[]; total: number };
        if (alive) setState({ kind: 'ready', ...data });
      } catch {
        if (alive) setState({ kind: 'error' });
      }
    })();
    return () => { alive = false; };
  }, [pointId, locale, attempt]);

  useEffect(() => {
    if (params.get('notice') !== 'created' || state.kind !== 'ready') return;
    const timer = window.setTimeout(() => {
      setPublished({ offerId: params.get('offer') });
      const rest = new URLSearchParams(params);
      rest.delete('notice');
      rest.delete('offer');
      router.replace(rest.size > 0 ? `${basePointPath}?${rest.toString()}` : basePointPath, { scroll: false });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [params, basePointPath, router, state.kind]);

  function go(href: string) {
    setPublished(null);
    setAdding(false);
    router.push(href);
  }

  const title = state.kind === 'ready' ? state.point.name : t('pointProducts.titleShort');
  const bar = <Bar title={title} onBack={() => go(origin.backHref)} backLabel={t(origin.backLabelKey)} />;
  if (state.kind === 'anonymous') return <Phone>{bar}<LoginRequired /><Nav active={origin.navActive} /></Phone>;
  if (state.kind !== 'ready') {
    return (
      <Phone>
        {bar}
        <main className={`body ${frame.list}`} aria-busy={state.kind === 'loading' || undefined}>
          {state.kind === 'loading' && <SkeletonRows />}
          {state.kind === 'error' && <LoadError title={t('pointProducts.loadError')} onRetry={() => { setState({ kind: 'loading' }); setAttempt((n) => n + 1); }} />}
          {state.kind === 'missing' && (
            <div className={`${frame.notice} ${frame.noticeWarn}`} role="status" data-testid="point-products-missing">
              <SellerIcon name="alert" size={20} />
              <p>{t('pointProducts.missing')}</p>
            </div>
          )}
        </main>
        <Nav active={origin.navActive} />
      </Phone>
    );
  }

  const cards = groupCards(state.offers);
  const publishedOffer = published && state.offers.find((offer) => offer.id === published.offerId);
  return (
    <Phone>
      {bar}
      <main className={`body ${frame.list}`} data-testid="point-products">
        <div className={frame.pointSummary}>
          <div className={frame.pointPin} aria-hidden="true"><SellerIcon name="storefront" size={20} /></div>
          <div className={frame.pointSummaryBody}>
            <p className={frame.pointSummaryTitle}>{t('pointProducts.heading', { count: state.total })}</p>
            <p className={frame.cap}>{state.point.addressText}</p>
          </div>
        </div>
        <button type="button" className="btn btn-p lg w" onClick={() => canChooseMethod ? setAdding(true) : go(newCardHref)}
          aria-haspopup={canChooseMethod ? 'dialog' : undefined} data-testid="point-products-add">
          <SellerIcon name="plus" size={20} />{t('pointProducts.add')}
        </button>
        {published && (
          <PublishedBanner
            text={t(publishedOffer?.buyerVisible ? 'showcase.published' : 'notice.created')}
            onClose={() => setPublished(null)}
            onAddMore={() => go(newCardHref)}
            onPreview={publishedOffer?.buyerVisible ? () => go(previewHref(publishedOffer.id, pointPath)) : undefined}
          />
        )}
        {state.total === 0 && (
          <div className={frame.pointEmptyBox} data-testid="point-products-empty">
            <SellerIcon name="grid" size={24} />
            <p>{t('pointProducts.empty')}</p>
          </div>
        )}
        {cards.map((card) => (
          <CardRow key={card.cardId} card={card}
            onOpen={() => go(`/seller?card=${card.cardId}&back=${back}`)}
            onAddPhoto={() => go(`/seller?edit=${card.cardId}&focus=photos&back=${back}`)} />
        ))}
        {state.drafts.map((draft) => (
          <DraftRow key={draft.id} draft={draft} onOpen={() => go(`/seller?draft=${draft.id}&back=${back}`)} />
        ))}
      </main>
      {adding && canChooseMethod && (
        <AddProductsSheet
          location={state.point}
          methods={methods}
          onSelect={(method) => go(method === 'manual' ? newCardHref : method === 'voice'
            ? `/seller/voice-input?point=${state.point.id}&back=${back}`
            : method === 'photo'
              ? `/seller/photo-input?point=${state.point.id}&back=${back}`
              : `/seller/text-input?point=${state.point.id}`)}
          onClose={() => setAdding(false)}
        />
      )}
      <Nav active={origin.navActive} />
    </Phone>
  );
}
