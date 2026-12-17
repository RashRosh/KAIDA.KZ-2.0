'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { DuplicateCandidate, DuplicateDifference } from '../../../modules/seller-input/contracts/duplicates.contract';
import type { HeldLineView } from '../../../modules/seller-text-input/contracts/seller-text-input.contract';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import { formatAmount } from '../../_components/format-amount';
import { Ic, Radio } from '../_kaida/ui';
import frame from '../_kaida/seller-screen.module.css';
import styles from './text-input.module.css';

const UNIT: Record<string, string> = { kg: 'кг', liter: 'л', piece: 'шт.', package: 'упак.' };
const HEADLINE: Record<HeldLineView['outcome'], MessageKey> = {
  same: 'duplicates.same',
  sameNoPrice: 'duplicates.sameNoPrice',
  differs: 'duplicates.differs',
  several: 'duplicates.several',
  off: 'duplicates.off',
  gone: 'duplicates.gone',
};

const amountOf = (value: string) => Number(value.replace(',', '.'));

// text-duplicates §4.1, §4.5 and text-price-update §3: the «Уже есть в точке» section. Candidates are only possible
// matches; a draft or a price change happens only by the Seller's explicit action, one card per line.
export function heldLineCanChange(line: HeldLineView) {
  return line.priceProposal?.state !== 'pending' && line.candidates.some((candidate) =>
    !candidate.blocked && (candidate.returnEligible || (candidate.priceEligible && (candidate.price !== null)
      && ((line.priceChoices?.length ?? 0) > 1 || (line.linePrice !== null && amountOf(candidate.price.amount) !== amountOf(line.linePrice))))));
}

function heldPrice(line: HeldLineView, pickedPrice?: string | null) {
  return (line.priceChoices?.length ?? 0) > 1 ? pickedPrice ?? null : line.linePrice;
}

export function heldOffer(line: HeldLineView, candidate: DuplicateCandidate, pickedPrice?: string | null) {
  const value = heldPrice(line, pickedPrice) ?? (candidate.returnEligible && !line.priceChoices ? candidate.price?.amount ?? null : null);
  return !candidate.blocked && line.priceProposal?.state !== 'pending' && candidate.price && value !== null
    && (candidate.returnEligible || (candidate.priceEligible && amountOf(candidate.price.amount) !== amountOf(value))) ? value : null;
}

export function SellerTextHeld({ inputId, held, pendingChangeSetIds, confirmHref, publishing, chosen, pickedPrice,
  changed, clashes, onChoose, onChoosePrice, onChanged }: {
  inputId: string;
  held: HeldLineView[];
  pendingChangeSetIds: string[];
  confirmHref: (id: string) => string;
  publishing: boolean;
  chosen: ReadonlyMap<number, string | null>;
  pickedPrice: ReadonlyMap<number, string | null>;
  changed: ReadonlySet<number>;
  clashes: ReadonlySet<number>;
  onChoose: (index: number, offerId: string | null) => void;
  onChoosePrice: (index: number, price: string) => void;
  onChanged: () => void;
}) {
  const { t } = useSellerI18n();
  const [busy, setBusy] = useState<number | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const reviewUrl = `/seller/text-input/review?input=${inputId}`;
  const price = (amount: string) => `${formatAmount(amount)} ₸`;

  function difference(item: DuplicateDifference): string {
    switch (item.kind) {
      case 'price': return t('duplicates.diffPrice', { card: price(item.card), text: price(item.text) });
      case 'priceNotStated': return t('duplicates.diffPriceNotStated');
      case 'priceUncertain': return t('duplicates.diffPriceUncertain');
      case 'priceConflict': return t('duplicates.diffPriceConflict', { prices: item.prices.map(price).join(' и ') });
      case 'nameLonger': return t('duplicates.diffNameLonger', { title: item.cardTitle });
      case 'nameShorter': return t('duplicates.diffNameShorter', { title: item.cardTitle });
      case 'nameDiffers': return t('duplicates.diffNameDiffers', { title: item.cardTitle });
      case 'nameUncertain': return t('duplicates.diffNameUncertain');
      case 'packNotInText': return t('duplicates.diffPackNotInText');
      case 'packNotInCard': return t('duplicates.diffPackNotInCard');
      case 'packUncertain': return t('duplicates.diffPackUncertain');
      case 'unitDiffers': return t('duplicates.diffUnit', { card: item.card ?? '—', text: UNIT[item.text] ?? item.text });
      case 'unitNotInText': return t('duplicates.diffUnitNotInText');
      case 'unitUncertain': return t('duplicates.diffUnitUncertain');
    }
  }

  async function createDraft(index: number) {
    setBusy(index);
    setFailed(null);
    try {
      const response = await fetch(`/api/seller/text-input/${encodeURIComponent(inputId)}/held/${index}/draft`, { method: 'POST' });
      if (!response.ok) throw new Error('held');
      onChanged();
    } catch {
      setFailed(index);
    }
    setBusy(null);
  }

  const warn = (text: string, testId?: string) => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--warning)' }} role="status" data-testid={testId}>
      <Ic name="alert" className="xs" /><p className="c" style={{ flex: 1, color: 'var(--warning)' }}>{text}</p>
    </div>
  );

  const candidateRow = (line: HeldLineView, candidate: DuplicateCandidate) => {
    const name = candidate.packLabel ? `${candidate.title} · ${candidate.packLabel}` : candidate.title;
    const proposal = line.priceProposal?.offerId === candidate.offerId ? line.priceProposal : null;
    const pending = proposal?.state === 'pending';
    const returning = Boolean(candidate.returnEligible) || proposal?.action === 'activate_offer';
    const value = heldPrice(line, pickedPrice.get(line.index)) ?? (pending ? proposal!.price : null) ?? (returning && !line.priceChoices ? candidate.price?.amount ?? null : null);
    const offerable = heldOffer(line, candidate, pickedPrice.get(line.index)) !== null;
    const selected = chosen.get(line.index) === candidate.offerId;
    const unit = candidate.price?.unit ? ` / ${candidate.price.unit}` : '';
    const priceDiffers = candidate.differences.some((item) => item.kind === 'price' || item.kind === 'priceConflict');
    return (
      <div key={candidate.offerId} style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid={`held-candidate-${candidate.offerId}`}>
        <div className={frame.textCandidateRow}>
          {offerable
            ? (
              <button type="button" role="radio" aria-checked={selected} aria-label={name} disabled={publishing} onClick={() => onChoose(line.index, selected ? null : candidate.offerId)}
                style={{ appearance: 'none', background: 'none', border: 0, padding: 10, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flex: 'none', display: 'inline-flex' }} data-testid="price-choice">
                <Radio on={selected} />
              </button>
            )
            : <span style={{ width: 24, flex: 'none' }} />}
          <div className={frame.sourceBody} style={{ gap: 2 }}>
            <div className={`ts ${frame.sourceTitle}`}>{name}</div>
            {candidate.price && (offerable || pending) && value
              ? <p className="c num" style={{ color: 'var(--ink)' }} data-testid="price-change">{amountOf(candidate.price.amount) !== amountOf(pending ? proposal!.price : value) && <>{price(candidate.price.amount)} → </>}<b>{price(pending ? proposal!.price : value)}</b>{unit}{returning && line.linePrice === null && !line.priceChoices && <> · {t('switchOn.cardPrice')}</>}</p>
              : candidate.price && <p className={`${frame.cap} num`}>{price(candidate.price.amount)}{unit}</p>}
            {pending
              ? <p className={styles.statusWarn}>{t('price.pending')}</p>
              : candidate.status === 'live'
                ? <p className={styles.statusLive}>{t('showcase.statusLive')}</p>
                : <p className={styles.statusOff}>{t('showcase.statusOff')}</p>}
          </div>
          <Link className={`btn btn-g sm ${frame.hoursRowBtn}`} href={`/seller?card=${candidate.cardId}`}>{t('duplicates.open')}</Link>
        </div>
        {candidate.blocked && !pending && warn(t(candidate.blocked.kind === 'contradiction' ? 'switchOn.contradiction' : 'switchOn.blocked'))}
        {candidate.blocked?.kind === 'pending' && !pending && <Link className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href={confirmHref(candidate.blocked.changeSetId)}>{t('availability.openConfirm')}</Link>}
        {candidate.differences.length > 0 && !(offerable && candidate.differences.every((item) => item.kind === 'price')) && (
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="held-differences">
            {candidate.differences.map((item, k) => <li key={k} className="c" style={{ color: 'var(--ink)' }}>{difference(item)}</li>)}
          </ul>
        )}
        {!candidate.priceEligible && priceDiffers && candidate.status === 'live' && line.candidates.length === 1 && (
          <Link className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href={`/seller?edit=${candidate.cardId}&back=${encodeURIComponent(reviewUrl)}`}>{t('duplicates.editPrice')}</Link>
        )}
      </div>
    );
  };

  return (
    <>
      {pendingChangeSetIds.length > 0 && (
        <div className={`banner warn ${frame.notice} ${frame.noticeWarn}`} role="status" data-testid="price-pending">
          <p className="c" style={{ color: 'var(--ink)' }}><b>{t('switchOn.pendingBanner')}</b></p>
          <Link className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href={confirmHref(pendingChangeSetIds[0]!)}>{t('availability.openConfirm')}</Link>
        </div>
      )}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="held-block">
        <div className={frame.sourceSectionLabel}>{t('duplicates.title', { count: held.length })}</div>
        <div className={styles.listCard}>
          {held.map((line) => {
            const conflict = Boolean(line.priceChoices && line.priceChoices.length > 1);
            // A line offers a new price only when some eligible card would actually change (or a conflict is to be chosen).
            const offerable = heldLineCanChange(line);
            return (
              <article key={line.index} className={styles.listRow} data-testid={`held-${line.index}`}>
                <div className={`ts ${frame.sourceTitle}`}>«{line.quote}»</div>
                {line.possiblyMerged && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--warning)' }} role="status" data-testid="held-merged">
                    <Ic name="alert" className="xs" />
                    <div style={{ flex: 1 }}>
                      <p className="c" style={{ color: 'var(--warning)' }}>{t('duplicates.merged')}</p>
                      {line.mergedFragments?.map((fragment, k) => <p key={k} className="c c2" style={{ fontStyle: 'italic' }}>«{fragment}»</p>)}
                    </div>
                  </div>
                )}
                {(changed.has(line.index) || line.priceProposal?.state === 'stale') && warn(t('price.changed'), 'price-changed')}
                {clashes.has(line.index) && warn(t('price.sameCard'), 'price-same-card')}
                {line.priceProposal?.state === 'applied' && <p className="c" role="status" style={{ color: 'var(--success)' }} data-testid="price-applied">{t(line.priceProposal.action === 'activate_offer' ? 'switchOn.applied' : 'price.applied', { price: price(line.priceProposal.price) })}</p>}
                <p className="c c2" data-testid="held-headline">
                  {offerable ? t(line.candidates.length > 1 ? 'price.chooseCard' : line.candidates.some((c) => c.returnEligible) ? 'switchOn.return' : 'price.newPrice') : t(line.priceProposal?.action === 'activate_offer' && line.priceProposal.state === 'pending' ? 'switchOn.return' : HEADLINE[line.outcome])}
                </p>
                {offerable && conflict && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="price-conflict">
                    <p className="c" style={{ color: 'var(--ink)' }}>{t('duplicates.choosePrice')}</p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {line.priceChoices!.map((choice) => (
                        <button key={choice} type="button" className={`chip ${frame.textChip}${pickedPrice.get(line.index) === choice ? ' on' : ''}`}
                          aria-pressed={pickedPrice.get(line.index) === choice}
                          disabled={publishing} onClick={() => onChoosePrice(line.index, choice)}>{price(choice)}</button>
                      ))}
                    </div>
                    <p className="c c2">{t('price.choiceNotName')}</p>
                  </div>
                )}
                {line.candidates.map((candidate) => candidateRow(line, candidate))}
                {failed === line.index && <p className="c" role="alert" style={{ color: 'var(--danger)' }}>{t('duplicates.error')}</p>}
                <div className={styles.rowFooterAction}>
                  {line.draftId
                    ? <Link className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href={`/seller?draft=${line.draftId}&back=${encodeURIComponent(reviewUrl)}`} data-testid="held-draft-made">{t('duplicates.draftMade')}</Link>
                    : (
                      <button type="button" className={`btn btn-g ${frame.inlineActionBtn}`} disabled={busy !== null || publishing}
                        aria-busy={busy === line.index || undefined} onClick={() => void createDraft(line.index)} data-testid="held-create-draft">
                        {busy === line.index ? t('duplicates.creating') : t('duplicates.create')}
                      </button>
                    )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}
