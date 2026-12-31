'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { SellerOfferView } from '@/modules/offers/contracts/seller-offer.contract';
import type { SellerChangeSetItemView, SellerChangeSetView } from '@/modules/seller-input/contracts/seller-change-set.contract';
import { useSellerI18n } from '../../../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../../../i18n/keys';
import { formatOfferPrice } from '../../../_components/cabinet-data';
import { photoUrl } from '../../../../../modules/media/contracts/photo.contract';
import { formatAmount } from '../../../../_components/format-amount';
import { priceBasisText } from '../../../../../modules/offers/price-unit/price-basis';
import { pluralKey } from '../../../_components/card-model';
import { buildConfirmEditHref, safeSellerBack } from '../../../_components/input-hub';
import { Bar, Ic, LoadError, LoginRequired, Phone, Thumb } from '../../../_kaida/ui';
import { SellerIcon } from '../../../_kaida/SellerIcon';
import frame from '../../../_kaida/seller-screen.module.css';
import { shouldShowConfirmResponsibility } from './confirm-responsibility';

type ApiResponse = { changeSet?: SellerChangeSetView; error?: { code?: string } };
type Phase = 'pending' | 'confirming' | 'failed' | 'conflict';
type Action = SellerChangeSetItemView['action'];

const kindKey: Record<Action, MessageKey> = {
  create_offer: 'confirm.kindCreate',
  update_offer: 'confirm.kindUpdate',
  deactivate_offer: 'confirm.kindDisable',
  activate_offer: 'confirm.kindEnable',
  reconfirm_offer: 'confirm.kindReconfirm',
  undo_reconfirm_offer: 'confirm.kindReconfirm',
};

const noticeFor: Record<Action, string> = {
  create_offer: 'created',
  update_offer: 'updated',
  deactivate_offer: 'disabled',
  activate_offer: 'enabled',
  reconfirm_offer: 'updated',
  undo_reconfirm_offer: 'updated',
};

function priceText(price: SellerChangeSetItemView['price']) {
  const formatted = formatOfferPrice(price);
  return formatted ? `${formatted.amount}${formatted.unit ? ` / ${formatted.unit}` : ''}` : null;
}

// The «было» wholesale line keeps the basis (unit, pack) it was saved with, not the one this change proposes.
function previousWholesaleText(previous: SellerChangeSetItemView['previousWholesale']) {
  if (!previous) return null;
  const basis = priceBasisText(previous.unit, previous.packLabel);
  return `${formatAmount(previous.amount)} ₸${basis ? ` ${basis}` : ''} · ${previous.batch}`;
}

// wholesale-price §3.1 / wholesale-only §2.1: «650 ₸ / кг · от 1 ящика (≈ 10 кг)» or «450 ₸ / кг · от 1 мешка».
function wholesaleText(wholesale: SellerChangeSetItemView['wholesale'] | SellerChangeSetItemView['previousWholesale'] | undefined, item: Pick<SellerChangeSetItemView, 'price' | 'packLabel'>) {
  if (!wholesale) return null;
  const basis = priceBasisText(item.price?.unit ?? wholesale.unit, item.packLabel);
  return `${formatAmount(wholesale.amount)} ₸${basis ? ` ${basis}` : ''} · ${wholesale.batch}`;
}

function Kv({ label, value, old }: { label: string; value: string; old?: string | null }) {
  return <div className={`kv ${frame.confirmKv}`}><span>{label}</span><span className="num">{old && old !== value ? `${old} → ${value}` : value}</span></div>;
}

function pointsScopeKey(count: number): 'confirm.pointsScope.one' | 'confirm.pointsScope.few' | 'confirm.pointsScope.many' {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) return 'confirm.pointsScope.many';
  if (mod10 === 1) return 'confirm.pointsScope.one';
  if (mod10 >= 2 && mod10 <= 4) return 'confirm.pointsScope.few';
  return 'confirm.pointsScope.many';
}

export function groupConfirmOperations(items: readonly SellerChangeSetItemView[]) {
  const created = items.filter((item) => item.action === 'create_offer');
  const updated = items.filter((item) => item.action !== 'create_offer' && item.action !== 'deactivate_offer');
  const hidden = items.filter((item) => item.action === 'deactivate_offer');
  const uniquePointCount = new Set(items.map((item) => item.location.id)).size;
  return {
    created,
    updated,
    hidden,
    uniquePointCount,
    isMixed: [created.length, updated.length, hidden.length].filter((count) => count > 0).length > 1,
  };
}

function ConflictPriceCompare({
  currentLabel,
  currentValue,
  enteredLabel,
  enteredValue,
}: {
  currentLabel: string;
  currentValue: string;
  enteredLabel: string;
  enteredValue: string;
}) {
  return (
    <div
      data-testid="confirm-conflict-compare"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
        gap: 10,
      }}
    >
      <div className={frame.confirmCard} style={{ gap: 4 }}>
        <span className={frame.cap}>{currentLabel}</span>
        <strong className="ts num" data-testid="confirm-conflict-current">{currentValue}</strong>
      </div>
      <div className={frame.confirmCard} style={{ gap: 4 }}>
        <span className={frame.cap}>{enteredLabel}</span>
        <strong className="ts num" data-testid="confirm-conflict-entered">{enteredValue}</strong>
      </div>
    </div>
  );
}

export function SellerConfirmChange({ changeSetId }: { changeSetId: string }) {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const params = useSearchParams();
  const targetOfferId = params.get('offer');
  // text-availability / text-price-update: a proposal opened from a text review returns there and shows its items row by row.
  const back = safeSellerBack(params.get('back'), '/seller');
  const textReview = back.startsWith('/seller/text-input/review?');
  const review = safeSellerBack(params.get('review'), '/seller');
  const reviewForCancel = textReview ? back : back === '/seller' && review.startsWith('/seller/text-input/review?') ? review : null;
  const fromTextReview = reviewForCancel !== null;
  const priceListReview = back === '/seller' && review === '/seller/price-list';
  const [changeSet, setChangeSet] = useState<SellerChangeSetView | null>(null);
  const [owned, setOwned] = useState<SellerOfferView[] | null>(null);
  const [load, setLoad] = useState<'loading' | 'anonymous' | 'error' | 'ready'>('loading');
  const [phase, setPhase] = useState<Phase>('pending');
  const [failure, setFailure] = useState<MessageKey>('confirm.failedText');
  const [attempt, setAttempt] = useState(0);

  const readOwnedOffers = useCallback(async () => {
    const response = await fetch(`/api/seller/offers?locale=${locale}`, { cache: 'no-store' });
    if (!response.ok) return null;
    return (await response.json() as { offers: SellerOfferView[] }).offers;
  }, [locale]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(`/api/seller/change-sets/${changeSetId}?locale=${locale}`, { cache: 'no-store' });
        if (!alive) return;
        if (response.status === 401) {
          setLoad('anonymous');
          return;
        }
        const data = await response.json() as ApiResponse;
        if (!response.ok || !data.changeSet) throw new Error('load');
        const offers = data.changeSet.status === 'proposed' && (targetOfferId || fromTextReview || priceListReview) ? await readOwnedOffers() : null;
        if (!alive) return;
        setChangeSet(data.changeSet);
        setOwned(offers);
        setLoad('ready');
      } catch {
        if (alive) setLoad('error');
      }
    })();
    return () => { alive = false; };
  }, [changeSetId, locale, targetOfferId, fromTextReview, priceListReview, readOwnedOffers, attempt]);

  if (load === 'loading') {
    return (
      <Phone>
        <Bar title={t('confirm.cardTitle')} />
        <main className="body" style={{ gap: 14 }} aria-busy="true">
          <span className="vh" role="status">{t('cabinet.loading')}</span>
          <div className="sk" style={{ height: 160, borderRadius: 10 }} />
          <div className="sk" style={{ height: 20, width: '60%' }} />
        </main>
      </Phone>
    );
  }
  if (load === 'anonymous') return <Phone><Bar title={t('confirm.cardTitle')} /><LoginRequired /></Phone>;
  if (load === 'error' || !changeSet) {
    return (
      <Phone>
        <Bar title={t('confirm.cardTitle')} onBack={() => router.push(priceListReview ? review : '/seller')} />
        <main className="body" style={{ gap: 14 }}>
          <LoadError title={t('review.loadError')} onRetry={() => { setLoad('loading'); setAttempt((value) => value + 1); }} />
        </main>
        <div className="foot"><Link className="btn btn-g w" href={priceListReview ? review : '/seller'}>{t(priceListReview ? 'confirm.backToEdit' : 'confirm.toOffers')}</Link></div>
      </Phone>
    );
  }

  const items = changeSet.items;
  const first = items[0]!;
  const isBatch = items.length > 1;
  const isCreate = !isBatch && first.action === 'create_offer';
  const textDraftBatch = fromTextReview && items.every((item) => item.action === 'create_offer');
  const publishes = priceListReview || textDraftBatch || (!isBatch && (first.action === 'create_offer' || first.action === 'update_offer' || first.action === 'activate_offer'));
  const cancelBack = priceListReview ? review : reviewForCancel ?? back;
  // seller-showcase-editor: the card editor passes the query that reopens it with this proposal's values.
  const reopen = params.get('reopen');
  const cardMode = items.every((item) => (item.action === 'create_offer' || item.action === 'update_offer') && item.cardId === first.cardId)
    && (reopen !== null || !isBatch) && !fromTextReview && !priceListReview;
  const editHref = priceListReview ? review : buildConfirmEditHref({
    reopen,
    changeSetId,
    back: cancelBack,
    fromTextReview,
    isCreate,
    isBatch,
    action: first.action,
    targetOfferId,
  });
  const current = targetOfferId ? owned?.find((offer) => offer.id === targetOfferId) : undefined;
  // The photo list the card will have after confirm: the proposed one, or the current one when the item keeps it.
  const resultingPhotoIds = (item: SellerChangeSetItemView) => item.photos
    ? item.photos.map((photo) => photo.id)
    : item.action === 'create_offer' ? [] : (current?.photos ?? []).map((photo) => photo.id);
  const withoutPhotos = !priceListReview && !textDraftBatch && !isBatch && (first.action === 'create_offer' || first.action === 'update_offer')
    && (first.action === 'create_offer' || first.photos !== undefined || current !== undefined)
    && resultingPhotoIds(first).length === 0;

  // A new card without photos has no photo list in the proposal; an edit without one keeps its photos unchanged.
  const cardPhotoIds = first.photos?.map((photo) => photo.id) ?? (first.action === 'create_offer' ? [] : undefined);
  const cardWithoutPhotos = cardMode && cardPhotoIds !== undefined && cardPhotoIds.length === 0;

  async function confirm() {
    setPhase('confirming');
    try {
      const response = await fetch(`/api/seller/change-sets/${changeSetId}/confirm`, { method: 'POST' });
      const data = await response.json() as ApiResponse;
      if (response.ok && data.changeSet) {
        const resultId = data.changeSet.items[0]?.resultOffer?.id ?? targetOfferId;
        // A card in several points is one publish for the Seller, not a batch.
        const kind = cardMode
          ? (items.every((item) => item.action === 'create_offer') ? 'created' : 'updated')
          : isBatch || textDraftBatch ? 'batch' : priceListReview ? 'updated' : noticeFor[first.action];
        const query = new URLSearchParams({ notice: kind });
        if (resultId && !priceListReview && !fromTextReview && (cardMode || !isBatch)) query.set('offer', resultId);
        // Replace, not push: Back from the list must not reopen an actionable review.
        router.replace(`${back}${back.includes('?') ? '&' : '?'}${query.toString()}`);
        return;
      }
      if (data.error?.code === 'OFFER_CHANGED' || ((fromTextReview || priceListReview) && response.status === 409)) {
        if (!fromTextReview && !priceListReview) setOwned(await readOwnedOffers());
        setPhase('conflict');
        return;
      }
      setFailure(data.error?.code === 'OFFER_PRICE_REQUIRED' ? 'confirm.priceRequiredText' : 'confirm.failedText');
      setPhase('failed');
    } catch {
      setFailure('confirm.failedText');
      setPhase('failed');
    }
  }

  // Re-propose the Seller's own values on top of the current Offer, then review again.
  async function refresh() {
    if (fromTextReview || priceListReview) {
      router.replace(cancelBack);
      return;
    }
    if (isBatch || !targetOfferId || first.action === 'create_offer') {
      router.replace(isBatch ? '/seller/batch' : back);
      return;
    }
    const body = first.action === 'update_offer'
      ? {
        action: 'update_offer',
        price: { amount: first.price?.amount ?? '', unit: first.price?.unitChoice ?? null },
        sellerComment: first.sellerComment ?? '',
        ...(first.photos ? { photoIds: first.photos.map((photo) => photo.id) } : {}),
      }
      : { action: first.action };
    setPhase('confirming');
    try {
      const response = await fetch(`/api/seller/offers/${targetOfferId}/change-sets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json() as ApiResponse;
      if (!response.ok || !data.changeSet) {
        router.replace(back);
        return;
      }
      const next = new URLSearchParams({ back, offer: targetOfferId });
      router.replace(`/seller/change-sets/${data.changeSet.id}?${next.toString()}`);
    } catch {
      router.replace(back);
    }
  }

  // Confirm · AI off / E6: the frame of every confirm state — back to editing in the bar, the actions in the foot.
  const busy = phase === 'confirming';
  const shell = (title: string, content: React.ReactNode, foot: React.ReactNode) => (
    <Phone>
      <Bar title={title} onBack={() => router.push(editHref)} backLabel={busy ? t('confirm.backDisabled') : t('confirm.backToEdit')} backDisabled={busy} />
      <main className={`body ${frame.list}`} style={{ opacity: busy ? 0.55 : undefined }} aria-busy={busy || undefined}>{content}</main>
      <div className="foot">{foot}</div>
    </Phone>
  );
  const errorBanner = (title: string, text: string) => (
    <div className={`${frame.notice} ${frame.noticeErr}`} role="alert">
      <SellerIcon name="alert" size={20} /><div className={frame.taskText}><b>{title}</b><p>{text}</p></div>
    </div>
  );
  const responsibility = (
    <div className={frame.pointNotice} role="note" data-testid="confirm-responsibility">
      <SellerIcon name="shield" size={20} /><p className={frame.pointNoticeText}>{t('confirm.responsibility')}</p>
    </div>
  );
  const noPhotoBanner = (
    <div className={frame.confirmNoPhoto}>
      <Ic name="image" className="c2" />
      <div className={frame.sourceBody}><div className={frame.sourceTitle}>{t('confirm.noPhotoTitle')}</div><p className={frame.sourceHint}>{t('confirm.noPhotoText')}</p></div>
      <Link className="btn btn-o sm" style={{ minHeight: 44, height: 'auto' }} href={editHref}>{t('confirm.addPhoto')}</Link>
    </div>
  );
  const backButton = (label: string) => busy
    ? <button type="button" className="btn btn-g w dis" disabled>{label}</button>
    : <Link className="btn btn-g w" href={editHref}>{label}</Link>;

  function describe(item: SellerChangeSetItemView, withOld: boolean, grouped = false) {
    const oldPriceList = priceListReview && withOld
      ? owned?.find((offer) => offer.cardId === item.cardId && offer.location.id === item.location.id)
      : undefined;
    const old = oldPriceList ?? (withOld && current && item.action === 'update_offer' ? current : undefined);
    const statusChange = item.action === 'activate_offer' || item.action === 'deactivate_offer';
    const nextStatus = item.action === 'activate_offer' ? 'priceList.statusOn' : 'priceList.statusOff';
    // A price change from a text review keeps the comment and photos; only the price rows are shown (text-price-update §3.6).
    const editsCard = item.action === 'create_offer' || (item.action === 'update_offer' && !fromTextReview && !priceListReview);
    return (
      <div key={item.id} className={grouped ? frame.textConfirmRow : frame.confirmCard}>
        <div className={frame.fieldHead}>
          <div className={frame.sourceTitle}>{item.product.name}</div>
          {!grouped && (
            <span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}>{t(fromTextReview && item.action === 'activate_offer' ? 'switchOn.return' : kindKey[item.action])}</span>
          )}
        </div>
        {!grouped && <div className={frame.sourceDivider} />}
        {(item.action === 'deactivate_offer' || item.action === 'create_offer') && item.packLabel && <Kv label={t('confirm.pack')} value={item.packLabel} />}
        <Kv label={t('confirm.point')} value={item.location.name} />
        {priceListReview && statusChange && (
          <Kv label={t('switchOn.status')} value={t(nextStatus)}
            old={t((oldPriceList ? oldPriceList.status === 'active' : item.action === 'deactivate_offer') ? 'priceList.statusOn' : 'priceList.statusOff')} />
        )}
        {/* text-price-update §3.6: point, pack, unit and old → new price for a price change from a text review. */}
        {fromTextReview && (item.action === 'update_offer' || item.action === 'activate_offer') ? (
          <>
            {!grouped && <Kv label={t('confirm.product')} value={item.product.name} />}
            {item.action === 'activate_offer' && <Kv label={t('switchOn.status')} value={t('switchOn.transition')} />}
            <Kv label={t('confirm.pack')} value={item.packLabel ?? t('confirm.notStated')} />
            <Kv label={t('confirm.unit')} value={item.price?.unit ?? t('confirm.notStated')} />
            <Kv label={t('confirm.price')} value={item.price ? `${formatAmount(item.price.amount)} ₸${item.priceFromCard ? ` · ${t('switchOn.cardPrice')}` : ''}` : t('review.noPrice')}
              old={item.previousPriceAmount && Number(item.previousPriceAmount) !== Number(item.price?.amount) ? `${formatAmount(item.previousPriceAmount)} ₸` : null} />
            {(owned ?? []).some((offer) => offer.cardId === item.cardId && offer.location.id !== item.location.id) && (
              <p className={frame.cap} data-testid="confirm-other-points">{t(item.action === 'activate_offer' ? 'switchOn.otherPoints' : 'confirm.otherPointsKeep')}</p>
            )}
          </>
        ) : (
          <Kv label={t('confirm.price')} value={priceText(item.price) ?? (item.wholesale ? `${wholesaleText(item.wholesale, item)} (${t('wholesale.onlyLabel')})` : t('review.noPrice'))}
            old={old?.price ? priceText(old.price) : priceListReview && withOld && item.price && item.previousPriceAmount
              ? priceText({ ...item.price, amount: item.previousPriceAmount })
              : old?.wholesale && (!priceListReview || item.price) ? t('wholesale.onlyLabel') : null} />
        )}
        {editsCard && (item.wholesale || item.previousWholesale) && (
          <Kv label={t('wholesale.title')} value={wholesaleText(item.wholesale, item) ?? t('wholesale.none')}
            old={item.previousWholesale !== undefined ? previousWholesaleText(item.previousWholesale) ?? t('wholesale.none') : null} />
        )}
        {editsCard && (!grouped || item.sellerComment) && (
          <Kv label={t('confirm.comment')} value={item.sellerComment ?? t('confirm.noComment')} old={old ? old.sellerComment ?? t('confirm.noComment') : null} />
        )}
      </div>
    );
  }

  const groupedOps = groupConfirmOperations(items);
  const groups = [
    { id: 'new', key: 'confirm.groupNew', summary: 'textUnified.drafts', items: groupedOps.created },
    { id: 'updated', key: 'confirm.groupUpdated', summary: 'textUnified.held', items: groupedOps.updated },
    { id: 'hidden', key: 'confirm.groupHidden', summary: 'textUnified.off', items: groupedOps.hidden },
  ] as const;
  const visibleGroups = groups.filter((group) => group.items.length > 0);
  const shouldGroupItems = groupedOps.isMixed || (items.length > 1 && visibleGroups.length >= 1);
  const pointsScopeText = groupedOps.uniquePointCount > 0
    ? t(pointsScopeKey(groupedOps.uniquePointCount), { count: groupedOps.uniquePointCount })
    : null;

  function renderItems(withOld: boolean) {
    if (!shouldGroupItems) return items.map((item) => describe(item, withOld));
    return (
      <>
        <p className={frame.cap} data-testid="text-confirm-summary">
          {visibleGroups.map((group) => t(group.summary, { count: group.items.length })).join(' · ')}
          {pointsScopeText ? ` · ${pointsScopeText}` : ''}
        </p>
        {visibleGroups.map((group) => (
          <section key={group.key} className={frame.textConfirmGroup} data-testid={`confirm-group-${group.id}`}>
            <h2 className={frame.sourceSectionLabel}>{t(group.key, { count: group.items.length })}</h2>
            <div className={frame.textConfirmSheet}>
              {group.items.map((item) => describe(item, withOld, true))}
            </div>
          </section>
        ))}
      </>
    );
  }

  if (changeSet.status === 'confirmed') {
    return (
      <Phone>
        <Bar title={t('confirm.doneTitle')} onBack={() => router.push('/seller')} />
        <main className={`body ${frame.list}`}>{renderItems(false)}</main>
        <div className="foot">
          {textReview
            ? <Link className="btn btn-p lg w" href={back}>{t('confirm.toTextReview')}</Link>
            : <Link className="btn btn-p lg w" href="/seller">{t('confirm.toOffers')}</Link>}
        </div>
      </Phone>
    );
  }

  if (cardMode) {
    const creates = items.filter((item) => item.action === 'create_offer').length;
    const updates = items.length - creates;
    const commonItem = items.find((item) => !item.priceOwn) ?? first;
    const amount = (value: string) => `${formatAmount(value)} ₸`;
    const title = updates > 0 ? t('confirm.changesTitle') : t('confirm.cardTitle');
    const previous = commonItem.previousPriceAmount && (!commonItem.price || Number(commonItem.previousPriceAmount) !== Number(commonItem.price.amount))
      ? commonItem.previousPriceAmount : null;
    const countText = updates === 0
      ? t(pluralKey('confirm.willPublish', creates), { count: creates })
      : `${t(pluralKey('card.willChange', updates), { count: updates })}${creates > 0 ? ` · ${t(pluralKey('card.willCreate', creates), { count: creates })}` : ''}`;
    const coverId = (cardPhotoIds ?? current?.photos?.map((photo) => photo.id) ?? [])[0];
    const head = (
      <div className={frame.confirmHead}>
        <Thumb photoUrl={coverId ? photoUrl(coverId, 'thumb') : null} size={72} radius={14} />
        <div className={frame.confirmHeadBody}>
          <div className={frame.sourceTitle}>{first.product.name}</div>
          {first.packLabel && phase === 'pending' && <p className={frame.cap}>{first.packLabel}</p>}
          {commonItem.price ? (
            <div className={frame.price}>{amount(commonItem.price.amount)}{commonItem.price.unit && <small> / {commonItem.price.unit}</small>}</div>
          ) : commonItem.wholesale ? (
            <div>
              <span className={frame.price}>{amount(commonItem.wholesale.amount)}{commonItem.wholesale.unit && <small> / {commonItem.wholesale.unit}</small>}</span>{' '}
              <span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}>{t('offer.wholesaleTag')}</span>
              <p className={frame.cap}>{commonItem.wholesale.batch}</p>
            </div>
          ) : null}
          {previous && phase === 'pending' && <p className={`${frame.cap} num`}>{t('card.pricePrevious', { price: amount(previous) }).toLowerCase()}</p>}
        </div>
      </div>
    );

    if (phase === 'conflict') {
      const mine = commonItem.price
        ? amount(commonItem.price.amount)
        : commonItem.wholesale ? `${amount(commonItem.wholesale.amount)} (${t('wholesale.onlyLabel')})` : t('review.noPrice');
      const live = owned?.find((offer) => offer.cardId === commonItem.cardId && offer.location.id === commonItem.location.id);
      const now = live?.price
        ? amount(live.price.amount)
        : live?.wholesale ? `${amount(live.wholesale.amount)} (${t('wholesale.onlyLabel')})` : t('review.noPrice');
      return shell(title, (
        <>
          <div className={`${frame.notice} ${frame.noticeWarn}`} role="alert" data-testid="confirm-conflict-heading">
            <SellerIcon name="refresh" size={20} />
            <div className={frame.taskText}>
              <b>{t('confirm.conflictHeading')}</b>
              <p>{live ? t('confirm.conflictPrice', { now, mine }) : t('confirm.conflictText')}</p>
            </div>
          </div>
          <ConflictPriceCompare
            currentLabel={t('confirm.currentPriceLabel')}
            currentValue={now}
            enteredLabel={t('confirm.enteredPriceLabel')}
            enteredValue={mine}
          />
          <p id="confirm-conflict-disabled-note" className={frame.cap}>{t('confirm.conflictRepublishDisabled')}</p>
        </>
      ), (
        <>
          <Link className="btn btn-p lg w" href={editHref} replace><SellerIcon name="refresh" size={20} />{t('card.reload')}</Link>
          <button
            type="button"
            className="btn btn-o lg w"
            disabled
            aria-describedby="confirm-conflict-disabled-note"
            data-testid="confirm-republish-disabled"
          >
            {cardWithoutPhotos ? t('confirm.publishWithoutPhoto') : t('confirm.publishCard')}
          </button>
          {backButton(t('confirm.backToEdit'))}
        </>
      ));
    }

    const single = items.length === 1 && updates === 0;
    return shell(title, (
      <>
        {phase === 'failed' && errorBanner(t('confirm.failedTitle'), t('card.sendErrorText'))}
        {cardWithoutPhotos && phase === 'pending' && noPhotoBanner}
        <div className={frame.confirmCard}>
          {head}
          {phase === 'pending' && (
            <>
              <div className={frame.sourceDivider} />
              {single ? <Kv label={t('confirm.point')} value={first.location.name} /> : items.map((item) => {
                const now = item.price?.amount ?? null;
                const before = item.previousPriceAmount;
                let value: string;
                if (now === null) {
                  const ws = item.wholesale ? `${amount(item.wholesale.amount)} · ${t('offer.wholesaleTag')}` : t('wholesale.onlyLabel');
                  value = before ? `${formatAmount(before)} → ${ws}` : ws;
                } else {
                  value = before && Number(before) !== Number(now) ? `${formatAmount(before)} → ${formatAmount(now)}` : amount(now);
                }
                return <Kv key={item.id} label={item.location.name} value={`${value}${item.priceOwn ? ` · ${t('cardScreen.own')}` : ''}`} />;
              })}
              {(first.wholesale || first.previousWholesale) && (
                <Kv label={t('wholesale.title')} value={wholesaleText(first.wholesale, first) ?? t('wholesale.none')}
                  old={first.previousWholesale !== undefined ? previousWholesaleText(first.previousWholesale) ?? t('wholesale.none') : null} />
              )}
              {cardPhotoIds !== undefined && first.sellerComment && <Kv label={t('confirm.comment')} value={first.sellerComment} />}
            </>
          )}
        </div>
        {phase !== 'failed' && (
          busy
            ? <p className="t">{countText}</p>
            : <p className="t" style={{ fontWeight: 500 }}><Ic name="layers" className="sm" style={{ verticalAlign: -4 }} /> {countText}</p>
        )}
        {!busy && responsibility}
      </>
    ), (
      <>
        <button type="button" className="btn btn-p lg w" onClick={() => void confirm()} disabled={busy} aria-busy={busy}>
          {busy && <span className="spin" />}
          {phase === 'failed' && <SellerIcon name="refresh" size={20} />}
          {phase === 'failed' ? t('cabinet.retry') : busy ? t('confirm.publishing') : cardWithoutPhotos ? t('confirm.publishWithoutPhoto') : t('confirm.publishCard')}
        </button>
        {backButton(t('confirm.backToEdit'))}
      </>
    ));
  }

  const primaryLabel = phase === 'failed'
    ? t('cabinet.retry')
    : busy ? (publishes ? t('confirm.publishing') : t('confirm.confirming'))
      : textDraftBatch ? t('confirm.publish')
      : fromTextReview ? t('confirm.confirm')
      : withoutPhotos ? t('confirm.publishWithoutPhoto')
        : publishes ? t('confirm.publish') : t('confirm.confirm');
  const secondary = fromTextReview || priceListReview ? t('confirm.cancel') : isCreate || first.action === 'update_offer' ? t('confirm.backToEdit') : t('confirm.cancel');

  if (phase === 'conflict') {
    return shell(t('confirm.title'), (
      <>
        <div className={`${frame.notice} ${frame.noticeWarn}`} role="alert" data-testid="confirm-conflict-heading">
          <SellerIcon name="refresh" size={20} />
          <div className={frame.taskText}>
            <b>{t('confirm.conflictHeading')}</b>
            <p>{t(priceListReview ? 'priceList.conflictError' : textDraftBatch ? 'textBatch.conflictError' : 'confirm.conflictText')}</p>
          </div>
        </div>
        {!textDraftBatch && !priceListReview && items.map((item) => {
          const now = current ?? owned?.find((offer) => offer.cardId === item.cardId && offer.location.id === item.location.id);
          const showsStatus = item.action === 'activate_offer' || item.action === 'deactivate_offer';
          const mine = showsStatus
            ? t(item.action === 'activate_offer' ? 'offers.statusActive' : 'offers.statusInactive')
            : priceText(item.price) ?? t('review.noPrice');
          const theirs = now
            ? showsStatus
              ? t(now.status === 'active' ? 'offers.statusActive' : 'offers.statusInactive')
              : priceText(now.price) ?? t('review.noPrice')
            : t('review.noPrice');
          return (
            <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className={frame.sourceTitle}>{t(kindKey[item.action])} · {item.product.name}</div>
              <ConflictPriceCompare
                currentLabel={t('confirm.currentPriceLabel')}
                currentValue={theirs}
                enteredLabel={t('confirm.enteredPriceLabel')}
                enteredValue={mine}
              />
            </div>
          );
        })}
        <p id="confirm-conflict-disabled-note" className={frame.cap}>{t('confirm.conflictRepublishDisabled')}</p>
      </>
    ), (
      <>
        <button type="button" className="btn btn-p lg w" onClick={() => void refresh()} disabled={busy}><SellerIcon name="refresh" size={20} />{t(priceListReview ? 'priceList.refresh' : textDraftBatch ? 'textBatch.refresh' : 'confirm.refresh')}</button>
        <button
          type="button"
          className="btn btn-o lg w"
          disabled
          aria-describedby="confirm-conflict-disabled-note"
          data-testid="confirm-republish-disabled"
        >
          {primaryLabel}
        </button>
        <button type="button" className="btn btn-g w" onClick={() => router.replace(cancelBack)} disabled={busy}>{t('confirm.cancel')}</button>
      </>
    ));
  }

  return shell(t('confirm.title'), (
    <>
      {phase === 'failed' && errorBanner(t('confirm.failedTitle'), t(failure))}
      {withoutPhotos && phase === 'pending' && noPhotoBanner}
      {renderItems(true)}
      {!shouldGroupItems && (
        <p className="t" style={{ fontWeight: 500 }} data-testid="confirm-points-scope">
          <Ic name="layers" className="sm" style={{ verticalAlign: -4 }} /> {t('confirm.count', { count: items.length })}
          {pointsScopeText ? ` · ${pointsScopeText}` : ''}
        </p>
      )}
      {shouldShowConfirmResponsibility(items) ? (!busy && responsibility) : <p className={frame.cap}>{t('confirm.hint')}</p>}
    </>
  ), (
    <>
      <button type="button" className="btn btn-p lg w" onClick={() => void confirm()} disabled={busy} aria-busy={busy}>
        {busy && <span className="spin" />}
        {phase === 'failed' && <Ic name="refresh" className="sm" />}{primaryLabel}
      </button>
      {backButton(secondary)}
    </>
  ));
}
