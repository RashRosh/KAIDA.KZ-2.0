'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import type { SellerOfferView } from '../../../modules/offers/contracts/seller-offer.contract';
import { archiveDaysLeft } from '../../../modules/offers/archive/archive';
import { formatAmount } from '../../_components/format-amount';
import { Bar, Ic, LoadError, LoginRequired, Phone, Sheet, SkeletonRows, Thumb, Toast, TOAST_MS } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { useReconfirm } from './ActualityScreens';
import { archivedCards, type ArchivedCard } from './archive-cards';
import type { SellerCard } from './card-model';

// seller-archive (S17 / AI-S17 «Countdown, review, restore, expiry»): archived cards with the archive date and the days
// left before the 30-day expiry; a card opens its review (price and points), «Восстановить на витрину» (the existing
// reconfirm) and «Удалить» with an explicit confirmation. Archive date and expiry come from the server.

type ArchiveData =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'error' }
  | { kind: 'ready'; cards: ArchivedCard[] };

function useArchiveData(locale: string) {
  const [data, setData] = useState<ArchiveData>({ kind: 'loading' });
  const request = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch(`/api/seller/offers?locale=${locale}`, { cache: 'no-store', signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401) { setData({ kind: 'anonymous' }); return; }
      // Not a Seller yet: nothing can be in the archive (an empty archive, not an error).
      if (response.status === 409) { setData({ kind: 'ready', cards: [] }); return; }
      if (!response.ok) throw new Error('archive');
      const { offers } = await response.json() as { offers: SellerOfferView[] };
      if (!controller.signal.aborted) setData({ kind: 'ready', cards: archivedCards(offers) });
    } catch {
      if (!controller.signal.aborted) setData((current) => current.kind === 'ready' ? current : { kind: 'error' });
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

function useDateFormat() {
  const { locale } = useSellerI18n();
  return new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-KZ', { day: 'numeric', month: 'long' });
}

function ExpiryLine({ card }: { card: ArchivedCard }) {
  const { t } = useSellerI18n();
  const format = useDateFormat();
  const left = archiveDaysLeft(card.archive.expiresAt, new Date());
  const expiresDate = format.format(new Date(card.archive.expiresAt));
  return (
    <>
      <p className={frame.cap} data-testid="archive-moved-on">{t('archive.movedOn', { date: format.format(new Date(card.archive.archivedAt)) })}</p>
      <span className={`${frame.state} ${frame.stateWarn}`} data-testid="archive-expires">
        <SellerIcon name="clock" />
        {left.today ? t('archive.expiresToday') : t('archive.expiresIn', { count: left.days })} · {t('archive.deleteDate', { date: expiresDate })}
      </span>
    </>
  );
}

function cardName(card: SellerCard) {
  return `${card.lead.product.name}${card.lead.packLabel ? ` · ${card.lead.packLabel}` : ''}`;
}

function priceOf(offer: SellerOfferView, t: ReturnType<typeof useSellerI18n>['t']) {
  if (offer.price) return <><span style={{ whiteSpace: 'nowrap' }}>{formatAmount(offer.price.amount)} ₸</span>{offer.price.unit ? ` / ${offer.price.unit}` : ''}</>;
  if (offer.wholesale) return <><span style={{ whiteSpace: 'nowrap' }}>{formatAmount(offer.wholesale.amount)} ₸</span>{offer.wholesale.unit ? ` / ${offer.wholesale.unit}` : ''} · {t('offer.wholesaleTag')}</>;
  return null;
}

export function SellerArchive() {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { data, reload } = useArchiveData(locale);
  const [toast, setToast] = useState<'deleted' | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const openId = params.get('card');
  const fromShowcase = params.get('from') === 'showcase';
  const archiveNavActive = fromShowcase ? 'showcase' : 'more';
  const archivePath = fromShowcase ? '/seller/archive?from=showcase' : '/seller/archive';
  const back = () => router.push(fromShowcase ? '/seller' : '/seller/more', { scroll: false });
  const screen = (title: string, content: React.ReactNode) => (
    <Phone>
      <Bar title={title} onBack={back} backLabel={t('editor.back')} />
      {content}
      {toast === 'deleted' && <Toast>{t('archive.deleted')}</Toast>}
      <Nav active={archiveNavActive} />
    </Phone>
  );
  // UI-23-03: avoid «Архив · 0» + duplicate «В архиве пусто»; show clean «Архив» when empty.
  const listTitle = data.kind === 'ready' && data.cards.length > 0
    ? t('archive.title', { count: data.cards.length })
    : t('archive.titleClean');

  if (data.kind === 'anonymous') return screen(listTitle, <LoginRequired />);
  if (data.kind === 'loading') return screen(listTitle, <main className={`body ${frame.list}`} aria-busy="true"><SkeletonRows /></main>);
  if (data.kind === 'error') {
    return screen(listTitle, <main className={`body ${frame.list}`}><LoadError title={t('archive.loadError')} onRetry={() => void reload()} /></main>);
  }

  const open = openId ? data.cards.find((card) => card.cardId === openId) : undefined;
  if (open) {
    return (
      <ArchiveReview
        key={open.cardId}
        card={open}
        onClose={() => router.push(archivePath, { scroll: false })}
        onEdit={() => router.push(`/seller?edit=${open.cardId}&back=${encodeURIComponent(`/seller/archive?card=${open.cardId}${fromShowcase ? '&from=showcase' : ''}`)}`, { scroll: false })}
        onRestored={() => router.push('/seller?notice=restored', { scroll: false })}
        onDeleted={async () => {
          await reload();
          setToast('deleted');
          router.replace(archivePath, { scroll: false });
        }}
        onStale={() => void reload()}
      />
    );
  }

  return screen(listTitle, (
    <main className={`body ${frame.list}`}>
      {data.cards.length === 0 ? (
        <div className={frame.empty} data-testid="archive-empty">
          <p>{t('archive.emptyExplain')}</p>
        </div>
      ) : (
        <div className={frame.notice} role="status"><SellerIcon name="clock" /><p>{t('archive.hint')}</p></div>
      )}
      {data.cards.map((card) => (
        <button key={card.cardId} type="button" className={frame.archiveRow} data-testid={`archive-row-${card.cardId}`}
          onClick={() => router.push(`/seller/archive?card=${card.cardId}${fromShowcase ? '&from=showcase' : ''}`, { scroll: false })}>
          <Thumb photoUrl={card.lead.photos?.[0] ? photoUrl(card.lead.photos[0].id, 'thumb') : null} size={56} radius={6} />
          <div className={frame.info}>
            <div className={frame.label}>{cardName(card)}</div>
            <ExpiryLine card={card} />
            <p className={frame.cap}>{t('archive.since', { date: new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-KZ', { day: 'numeric', month: 'long' }).format(new Date(card.actuality!.lastConfirmedAt)) })}</p>
            <span className="c" style={{ color: 'var(--primary-text)', fontWeight: 500 }}>{t('archive.restoreShort')}</span>
          </div>
          <SellerIcon name="right" />
        </button>
      ))}
    </main>
  ));
}

// §4.4 / §4.5: the review before a restore — photo, name, price and unit for every switched-on point; «Удалить» asks first.
function ArchiveReview({ card, onClose, onEdit, onRestored, onDeleted, onStale }: {
  card: ArchivedCard;
  onClose: () => void;
  onEdit: () => void;
  onRestored: () => void;
  onDeleted: () => Promise<void>;
  onStale: () => void;
}) {
  const { t } = useSellerI18n();
  const ids = useId();
  const reconfirm = useReconfirm();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const active = card.offers.filter((offer) => offer.status === 'active');
  const cover = card.lead.photos?.[0];
  const name = cardName(card);

  async function restore() {
    if (await reconfirm.confirm([card.cardId])) onRestored();
    else onStale();
  }

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(false);
    try {
      const response = await fetch(`/api/seller/cards/${card.cardId}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevisions: Object.fromEntries(active.map((offer) => [offer.id, offer.revision])) }),
      });
      if (!response.ok) throw new Error('delete');
      setConfirming(false);
      await onDeleted();
    } catch {
      setDeleteError(true);
      onStale();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Phone>
      <Bar title={name} onBack={onClose} backLabel={t('editor.back')} />
      <main className={`body ${frame.list}`} data-testid="archive-review">
        <div className={`img${cover ? '' : ' fb'}`} style={{ height: 150, borderRadius: 10, opacity: 0.7, flex: 'none' }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- owner-only photo route */}
          {cover ? <img src={photoUrl(cover.id, 'display')} alt="" /> : <Ic name="logo" />}
        </div>
        <span className={`${frame.pointBadge} ${frame.detailBadgeMuted}`}><SellerIcon name="clock" size={14} />{t('archive.status')}</span>
        <ExpiryLine card={card} />
        <p className="t c2">{t('archive.reviewHint')}</p>
        <div className={`card ${frame.detailActions}`} data-testid="archive-review-points">
          {active.map((offer) => (
            <div key={offer.id} className="li" data-testid={`archive-point-${offer.id}`}>
              <SellerIcon name="pin" size={20} className="c2" />
              <div className={frame.sourceBody}>
                <div className={`ts ${frame.sourceTitle}`}>{offer.location.name}</div>
                <p className={frame.cap}>{priceOf(offer, t)}</p>
              </div>
            </div>
          ))}
        </div>
        {(reconfirm.error || deleteError) && (
          <div className={`${frame.notice} ${frame.noticeErr}`} role="alert">
            <SellerIcon name="alert" size={20} /><p>{t(reconfirm.error ? 'archive.restoreError' : 'archive.deleteError')}</p>
          </div>
        )}
        <button type="button" className="btn btn-o w" onClick={onEdit}><SellerIcon name="pencil" size={18} />{t('offerManage.edit')}</button>
        <button type="button" className="btn btn-do w" onClick={() => { setDeleteError(false); setConfirming(true); }} data-testid="archive-delete">{t('archive.delete')}</button>
      </main>
      <div className="foot">
        <button type="button" className="btn btn-p lg w" disabled={reconfirm.busy || deleting} onClick={() => void restore()} data-testid="archive-restore">
          <SellerIcon name="checkCircle" size={20} />{t('archive.restore')}
        </button>
      </div>
      {confirming && (
        <Sheet title={t('archive.deleteTitle', { name })} onClose={() => setConfirming(false)} role="alertdialog" closeButton={false} describedBy={`${ids}-delete`}>
          <div id={`${ids}-delete`} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p className="t c2">{t('archive.deletePoints')}</p>
            <ul data-testid="archive-delete-points" style={{ margin: 0, paddingLeft: 20 }}>
              {active.map((offer) => <li key={offer.id} className="t">{offer.location.name}</li>)}
            </ul>
            <p className="t c2">{t('archive.deleteText')}</p>
          </div>
          <button type="button" className="btn btn-p lg w" onClick={() => setConfirming(false)} data-autofocus>{t('offerManage.cancel')}</button>
          <button type="button" className="btn btn-do w" disabled={deleting} aria-busy={deleting} onClick={() => void remove()} data-testid="archive-delete-confirm">
            {t('archive.deleteConfirm')}
          </button>
        </Sheet>
      )}
    </Phone>
  );
}
