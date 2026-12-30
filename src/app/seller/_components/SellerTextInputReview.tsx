'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { OfferDraftView } from '../../../modules/offers/drafts/offer-draft.contract';
import type { SellerChangeSetView } from '../../../modules/seller-input/contracts/seller-change-set.contract';
import {
  TEXT_UNIFIED_ITEM_LIMIT,
  type SellerTextSubmissionView,
  type TextUnifiedChangedRows,
  type TextUnifiedProposalBody,
} from '../../../modules/seller-text-input/contracts/seller-text-input.contract';
import type { SellerView } from '../../../modules/sellers/contracts/seller.contract';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import { formatAmount } from '../../_components/format-amount';
import { Bar, Ic, LoadError, LoginRequired, Phone } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { missingDraftFields } from './card-model';
import { availabilitySummary, defaultAvailabilityTicks, SellerTextAvailability } from './SellerTextAvailability';
import { heldLineCanChange, heldOffer, SellerTextHeld } from './SellerTextHeld';
import styles from './text-input.module.css';
import { VoiceReviewSource } from './VoiceReviewSource';
import { PhotoReviewSource } from './PhotoReviewSource';

const REVIEW_STORAGE_PREFIX = 'kaida:text-input-review:';

type Review =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'unavailable' }
  | { kind: 'error' }
  | { kind: 'ready'; submission: SellerTextSubmissionView; pointName: string | null };

// The original text is never stored on the server (§6.5); this tab may still hold it from the submission.
function readRawText(inputId: string | null): string | null {
  if (!inputId) return null;
  try {
    const raw = sessionStorage.getItem(`${REVIEW_STORAGE_PREFIX}${inputId}`);
    return raw ? (JSON.parse(raw) as { rawText?: string }).rawText ?? null : null;
  } catch {
    return null;
  }
}

function unitShort(unit: OfferDraftView['payload']['unit']): string {
  if (!unit) return '';
  if (unit.code === 'other') return unit.value;
  return ({ kg: 'кг', liter: 'л', piece: 'шт.', package: 'упак.' } as const)[unit.code] ?? '';
}

export function draftSelection({ missing, choices, locationId, uncertain }: {
  missing: MessageKey[]; choices: string[] | undefined; locationId: string | null; uncertain: boolean;
}) {
  const isReady = missing.length === 0 && !choices && Boolean(locationId);
  if (!isReady) return 'unavailable';
  return uncertain ? 'unselected' : 'selected';
}

export function extractDraftSourceSnippet(draft: Pick<OfferDraftView, 'payload'>): string | null {
  const quote = draft.payload.aiHints?.sourceQuote?.trim();
  return quote ? quote : null;
}

export function draftNeedsSellerDecision(row: {
  missing: readonly unknown[];
  choices?: readonly string[];
  uncertain?: unknown;
  changed?: boolean;
}): boolean {
  return row.missing.length > 0 || Boolean(row.choices && row.choices.length > 0) || Boolean(row.uncertain) || Boolean(row.changed);
}

export function orderReviewDraftRows<T extends { needsDecision: boolean }>(rows: readonly T[]): T[] {
  const decisionFirst: T[] = [];
  const rest: T[] = [];
  for (const row of rows) {
    if (row.needsDecision) decisionFirst.push(row);
    else rest.push(row);
  }
  return [...decisionFirst, ...rest];
}

export function textDraftPublishReturn(inputId: string, drafts: number, selected: number, held: number, availability: number) {
  const review = `/seller/text-input/review?input=${encodeURIComponent(inputId)}`;
  const hasRemaining = drafts > selected || held > 0 || availability > 0;
  return new URLSearchParams(hasRemaining ? { back: review } : { back: '/seller', review });
}

// seller-ai-text-real-parser §16: the review of one submission, recovered from the Seller's own server record (24 h)
// after a reload, navigation away or in a new tab.
export function SellerTextInputReviewScreen() {
  const params = useSearchParams();
  const inputId = params.get('input');
  // seller-voice-input: the list came from a recording (the voice screen opens the review with `source=voice`);
  // seller-photo-input: from photos of a price list (`source=photo`).
  const source = params.get('source');
  return <SellerTextInputReview key={inputId} inputId={inputId} fromVoice={source === 'voice'} fromPhoto={source === 'photo'} />;
}

function SellerTextInputReview({ inputId, fromVoice, fromPhoto }: { inputId: string | null; fromVoice: boolean; fromPhoto: boolean }) {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const [review, setReview] = useState<Review>({ kind: 'loading' });
  const [rawText, setRawText] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<'textUnified.changed' | 'textUnified.error' | null>(null);
  const [heldSelection, setHeldSelection] = useState(new Map<number, string | null>());
  const [pickedPrice, setPickedPrice] = useState(new Map<number, string | null>());
  const [availabilitySelection, setAvailabilitySelection] = useState(new Map<number, string[]>());
  const [changedRows, setChangedRows] = useState<TextUnifiedChangedRows>({});

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (!inputId) { setReview({ kind: 'unavailable' }); return; }
        const response = await fetch(`/api/seller/text-input/${encodeURIComponent(inputId)}?locale=${locale}`, { cache: 'no-store' });
        if (!alive) return;
        if (response.status === 401) { setReview({ kind: 'anonymous' }); return; }
        if (response.status === 404) { setReview({ kind: 'unavailable' }); return; }
        if (!response.ok) throw new Error('review');
        const { submission } = await response.json() as { submission: SellerTextSubmissionView };
        let pointName: string | null = null;
        if (submission.locationId) {
          const me = await fetch(`/api/seller/me?locale=${locale}`, { cache: 'no-store' });
          if (me.ok) {
            const { seller } = await me.json() as { seller: SellerView | null };
            pointName = seller?.locations.find((location) => location.id === submission.locationId)?.name ?? null;
          }
        }
        if (!alive) return;
        setRawText(readRawText(submission.inputId));
        setReview({ kind: 'ready', submission, pointName });
      } catch {
        if (alive) setReview({ kind: 'error' });
      }
    })();
    return () => { alive = false; };
  }, [inputId, locale, attempt]);

  const back = <Bar title={t('textInput.reviewTitle')} onBack={() => router.push('/seller')} backDisabled={publishing} />;
  if (review.kind === 'anonymous') return <Phone>{back}<LoginRequired /></Phone>;
  if (review.kind === 'loading') {
    return <Phone>{back}<main className="body" aria-busy="true"><p className="c c2">{t('textInput.loading')}</p></main></Phone>;
  }
  if (review.kind === 'error') {
    return <Phone>{back}<main className="body"><LoadError title={t('textInput.reviewLoadError')} onRetry={() => { setReview({ kind: 'loading' }); setAttempt((value) => value + 1); }} /></main></Phone>;
  }
  if (review.kind === 'unavailable') {
    return (
      <Phone>
        {back}
        <main className="body" style={{ gap: 12 }} data-testid="text-review-unavailable">
          <h2 className="h3">{t('textInput.reviewUnavailableTitle')}</h2>
          <p className="t c2">{t('textInput.reviewUnavailableText')}</p>
          <Link className="btn btn-g w" href="/seller?tab=drafts">{t('textInput.toShowcase')}</Link>
        </main>
      </Phone>
    );
  }

  const { submission, pointName } = review;
  const uncertainByDraft = new Map(submission.uncertain.map((item) => [item.draftId, item]));
  if (submission.status !== 'succeeded') {
    return (
      <Phone>
        {back}
        <main className="body" style={{ gap: 12 }} data-testid="text-review-not-ready">
          <p className="t">{t(submission.status === 'processing' ? 'textInput.reviewProcessing' : 'textInput.reviewFailed')}</p>
          <Link className="btn btn-g w" href="/seller/text-input">{t('textInput.title')}</Link>
        </main>
      </Phone>
    );
  }
  const nothingAtAll = submission.drafts.length === 0 && submission.skipped.length === 0 && submission.notices.length === 0
    && submission.unavailableDrafts === 0 && submission.availability.length === 0 && submission.held.length === 0;
  const reload = () => { setReview({ kind: 'loading' }); setAttempt((value) => value + 1); };
  // text-duplicates §4.2: a draft whose prices conflict stays unpublishable until the Seller chooses (empty price).
  const choicesByDraft = new Map(submission.priceChoices.map((entry) => [entry.draftId, entry.choices]));
  const notesByDraft = new Map(submission.draftNotes.map((entry) => [entry.draftId, entry.otherPacks]));
  async function choosePrice(draft: OfferDraftView, price: string) {
    const response = await fetch(`/api/seller/drafts/${draft.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft.payload, price }),
    }).catch(() => null);
    if (response?.ok) reload();
  }
  // text-availability §4.1 item 4: one summary line — counts only — when the list also holds «нет в наличии».
  const availability = availabilitySummary(submission.availability);
  const acted = submission.publishedDrafts > 0 || availability.off > 0 || availability.pending > 0;
  const availabilityLine = submission.availability.length === 0 ? null : acted
    ? t('availability.summaryAfter', { published: submission.publishedDrafts, off: availability.off, waiting: submission.drafts.length + availability.open })
    : t('availability.summaryBefore', { drafts: submission.drafts.length, choose: availability.open });
  // text-duplicates §4.5: held lines are counted in the same one-line summary.
  const heldCount = submission.held.length;
  const summary = heldCount === 0 ? availabilityLine : availabilityLine
    ? `${availabilityLine} · ${t('duplicates.summaryPart', { count: heldCount })}`
    : t('duplicates.summary', { drafts: submission.drafts.length, held: heldCount });

  const pendingByDraft = new Map((submission.pendingDraftProposals ?? []).map(({ draftId, changeSetId }) => [draftId, changeSetId]));
  const rawRows = submission.drafts.map((draft) => {
    const missing = missingDraftFields(draft.payload);
    const uncertain = uncertainByDraft.get(draft.id);
    const price = draft.payload.price.trim();
    const choices = price ? undefined : choicesByDraft.get(draft.id);
    const selectionKey = `${draft.id}:${draft.updatedAt}`;
    const atReviewPoint = draft.payload.points.some(({ locationId }) => locationId === submission.locationId);
    const state = draftSelection({ missing, choices, locationId: atReviewPoint ? submission.locationId : null, uncertain: Boolean(uncertain) });
    const pending = pendingByDraft.get(draft.id);
    const isReady = state !== 'unavailable' && !pending;
    const changed = Boolean(changedRows.drafts?.includes(draft.id));
    const sourceSnippet = extractDraftSourceSnippet(draft);
    const needsDecision = draftNeedsSellerDecision({ missing, choices, uncertain, changed });
    return {
      draft,
      missing,
      uncertain,
      price,
      choices,
      selectionKey,
      isReady,
      pending,
      changed,
      sourceSnippet,
      needsDecision,
      checked: isReady && (selection[selectionKey] ?? (state === 'selected')),
    };
  });
  const rows = orderReviewDraftRows(rawRows);
  const decisionRows = rows.filter((row) => row.needsDecision);
  const readyRows = rows.filter((row) => !row.needsDecision);
  const ready = rows.filter((row) => row.isReady);
  const selected = ready.filter((row) => row.checked);
  const allSelected = ready.length === selected.length;
  const chosen = new Map(submission.held.map((line) => [
    line.index, heldSelection.has(line.index) ? heldSelection.get(line.index)! : line.returnPreselect ?? line.pricePreselect,
  ]));
  const ticks = new Map(submission.availability.map((view) => [
    view.index, (availabilitySelection.get(view.index) ?? defaultAvailabilityTicks(view))
      .filter((id) => view.candidates.some((candidate) => candidate.offerId === id && candidate.selectable)),
  ]));
  const shown = (candidates: { offerId: string; revision: number }[]) => candidates.map(({ offerId, revision }) => ({ offerId, revision }));
  const heldPicks = submission.held.flatMap((line) => {
    const candidate = line.candidates.find(({ offerId }) => offerId === chosen.get(line.index));
    const price = candidate ? heldOffer(line, candidate, pickedPrice.get(line.index)) : null;
    return price !== null && candidate ? [{ line, candidate, price }] : [];
  });
  const pricesByOffer = new Map<string, Set<number>>();
  for (const { candidate, price } of heldPicks) {
    const prices = pricesByOffer.get(candidate.offerId) ?? new Set<number>();
    prices.add(Number(price.replace(',', '.')));
    pricesByOffer.set(candidate.offerId, prices);
  }
  const offOffers = new Set([...ticks.values()].flat());
  const clashes = new Set(heldPicks.filter(({ candidate }) => pricesByOffer.get(candidate.offerId)!.size > 1).map(({ line }) => line.index));
  const sharedOffers = new Set([...offOffers].filter((id) => pricesByOffer.has(id)));
  const conflictQuotes = [
    ...heldPicks.filter(({ candidate, line }) => sharedOffers.has(candidate.offerId) || clashes.has(line.index)).map(({ line }) => line.quote),
    ...submission.availability.filter(({ index }) => ticks.get(index)!.some((id) => sharedOffers.has(id))).map((view) => view.sourceQuote ?? view.label),
  ];
  const count = selected.length + pricesByOffer.size + offOffers.size;
  const selectionSummary = [
    selected.length && t('textUnified.drafts', { count: selected.length }),
    pricesByOffer.size && t('textUnified.held', { count: pricesByOffer.size }),
    offOffers.size && t('textUnified.off', { count: offOffers.size }),
  ].filter(Boolean).join(' · ');
  const showPanel = ready.length > 0 || submission.held.some(heldLineCanChange) || availability.open > 0;
  function confirmHref(changeSetId: string, next?: { drafts: string[]; held: number[]; off: Set<string> }) {
    const draftsDone = new Set(next?.drafts ?? [...pendingByDraft].filter(([, id]) => id === changeSetId).map(([draftId]) => draftId));
    const heldDone = new Set(next?.held ?? submission.held.filter((line) => line.priceProposal?.changeSetId === changeSetId).map(({ index }) => index));
    const remainingHeld = submission.held.filter((line) => !heldDone.has(line.index) && (
      heldLineCanChange(line) || line.priceProposal?.state === 'pending'
      || (!line.draftId && line.priceProposal?.state !== 'applied' && line.outcome !== 'same' && line.outcome !== 'sameNoPrice')
    )).length;
    const remainingAvailability = submission.availability.filter((view) => view.candidates.some((candidate) =>
      (candidate.selectable && !next?.off.has(candidate.offerId))
      || (candidate.blocked?.kind === 'pending' && candidate.blocked.changeSetId !== changeSetId)
    )).length;
    const params = textDraftPublishReturn(submission.inputId, submission.drafts.length, draftsDone.size, remainingHeld, remainingAvailability);
    return `/seller/change-sets/${encodeURIComponent(changeSetId)}?${params}`;
  }

  async function refreshAfterConflict(changed: TextUnifiedChangedRows) {
    const response = await fetch(`/api/seller/text-input/${encodeURIComponent(submission.inputId)}?locale=${locale}`, {
      cache: 'no-store',
    });
    if (response.status === 404) { setReview({ kind: 'unavailable' }); return; }
    if (response.status === 401) { setReview({ kind: 'anonymous' }); return; }
    if (!response.ok) throw new Error('text review reload');
    const { submission: fresh } = await response.json() as { submission: SellerTextSubmissionView };
    const draftVersions = new Map(submission.drafts.map(({ id, updatedAt }) => [id, updatedAt]));
    const draftChanges = new Set(changed.drafts ?? []);
    const heldChanges = new Set(changed.held ?? []);
    const availabilityChanges = new Set(changed.availability ?? []);
    const candidateKey = (candidates: { offerId: string; revision: number; blocked?: unknown }[]) =>
      candidates.map((candidate) => `${candidate.offerId}:${candidate.revision}:${JSON.stringify(candidate.blocked)}`).sort().join('|');
    for (const { id, updatedAt } of fresh.drafts) {
      if (draftVersions.has(id) && draftVersions.get(id) !== updatedAt) draftChanges.add(id);
    }
    for (const line of fresh.held) {
      const previous = submission.held.find(({ index }) => index === line.index);
      if (previous && candidateKey(previous.candidates) !== candidateKey(line.candidates)) heldChanges.add(line.index);
    }
    for (const view of fresh.availability) {
      const previous = submission.availability.find(({ index }) => index === view.index);
      if (previous && candidateKey(previous.candidates) !== candidateKey(view.candidates)) availabilityChanges.add(view.index);
    }
    setSelection((current) => ({ ...current, ...Object.fromEntries(fresh.drafts
      .filter(({ id }) => draftChanges.has(id)).map(({ id, updatedAt }) => [`${id}:${updatedAt}`, false])) }));
    setHeldSelection((current) => new Map([...current, ...[...heldChanges].map((index) => [index, null] as const)]));
    setPickedPrice((current) => new Map([...current, ...[...heldChanges].map((index) => [index, null] as const)]));
    setAvailabilitySelection((current) => new Map([...current, ...[...availabilityChanges].map((index): [number, string[]] => [index, []])]));
    setChangedRows({ drafts: [...draftChanges], held: [...heldChanges], availability: [...availabilityChanges] });
    setPublishError('textUnified.changed');
    setReview({ kind: 'ready', submission: fresh, pointName });
  }

  async function prepareProposal() {
    if (!count || publishing || conflictQuotes.length || count > TEXT_UNIFIED_ITEM_LIMIT) return;
    setPublishing(true);
    setPublishError(null);
    try {
      const draftIds = selected.map(({ draft }) => draft.id);
      const held = heldPicks.map(({ line, candidate, price }) => ({
        index: line.index, offerId: candidate.offerId, shown: shown(line.candidates),
        price: candidate.returnEligible && line.linePrice === null && !line.priceChoices ? null : price,
        ...(candidate.returnEligible ? { action: 'activate_offer' as const } : {}),
      }));
      const statements = submission.availability.flatMap((view) => {
        const selected = ticks.get(view.index)!;
        return selected.length ? [{ index: view.index, shown: shown(view.candidates), selected }] : [];
      });
      const body: TextUnifiedProposalBody = { drafts: draftIds, held, availability: statements };
      const response = await fetch(`/api/seller/text-input/${encodeURIComponent(submission.inputId)}/proposal?locale=${locale}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (response.status === 409) {
        const { changed } = await response.json() as { changed: TextUnifiedChangedRows };
        await refreshAfterConflict(changed);
        return;
      }
      if (!response.ok) throw new Error('text proposal');
      const { changeSet } = await response.json() as { changeSet: SellerChangeSetView };
      router.push(confirmHref(changeSet.id, { drafts: draftIds, held: held.map(({ index }) => index), off: offOffers }));
    } catch {
      setPublishError('textUnified.error');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <Phone>
      {back}
      <main className={`body ${frame.list}`} data-testid="text-input-review">
        <div className={styles.reviewMeta}>
          {pointName && <p className="c c2" data-testid="text-review-point">{t('textInput.reviewFor', { name: pointName })}</p>}
          {summary && (
            <p className={`${styles.reviewSummaryLine} ${acted ? styles.reviewSummaryOk : ''}`} role="status" data-testid="text-review-summary">
              {summary}
            </p>
          )}
          {submission.drafts.length > 0 && <p className={styles.reviewHint}>{t('textInput.checkDrafts')}</p>}
          {fromVoice && <VoiceReviewSource inputId={submission.inputId} />}
          {fromPhoto && <PhotoReviewSource inputId={submission.inputId} />}
          {rawText ? (
            <>
              <div className={`c c2 ${styles.rawText}`} role="region" aria-label={t('textInput.label')} tabIndex={0} data-testid="text-review-raw">{rawText}</div>
              {submission.parser === 'real' && !fromVoice && !fromPhoto && (
                <p className="c" role="note" data-testid="text-input-reminder">{t('textInput.reminder')}</p>
              )}
            </>
          ) : (
            <p className="c" role="note" data-testid="text-review-raw-unavailable">{t('textInput.rawTextUnavailable')}</p>
          )}
          {submission.publishedDrafts > 0 && (
            <p className="c" role="status" data-testid="text-review-published">{t('textInput.publishedDrafts', { count: submission.publishedDrafts })}</p>
          )}
          {submission.deletedDrafts > 0 && (
            <p className="c" role="status" data-testid="text-review-deleted">{t('textInput.deletedDrafts', { count: submission.deletedDrafts })}</p>
          )}
        </div>
        {(submission.availability.length > 0 || heldCount > 0) && submission.drafts.length > 0 && (
          <div className={frame.sourceSectionLabel}>{t('availability.newTitle', { count: submission.drafts.length })}</div>
        )}
        {nothingAtAll && (
          <div className={frame.empty}>
            <Ic name="box" className="lg c2" />
            <h2 className="h3">{t('textInput.emptyTitle')}</h2>
            <p className="c c2">{t('textInput.emptyText')}</p>
            <Link className={`btn btn-o w ${frame.pointAddBtn}`} href="/seller?new=1">{t('source.manual')}</Link>
          </div>
        )}
        {ready.length > 0 && (
          <div className={styles.selectionBar}>
            <p className={`c c2 ${styles.selectionCount}`} role="status">{t('textBatch.selected', { count: selected.length, total: ready.length })}</p>
            <button type="button" className={`btn btn-g ${styles.batchButton}`} disabled={publishing}
              onClick={() => setSelection(Object.fromEntries(ready.map(({ selectionKey }) => [selectionKey, !allSelected])))}>
              {t(allSelected ? 'textBatch.deselectAll' : 'textBatch.selectAll')}
            </button>
          </div>
        )}
        {rows.length > 0 && (() => {
          const renderRow = ({ draft, missing, uncertain, price, choices, selectionKey, isReady, checked, pending, changed, sourceSnippet }: typeof rows[number]) => {
            const otherPacks = notesByDraft.get(draft.id);
            const title = draft.payload.title.trim() || t('showcase.draftUntitled');
            return (
              <article key={draft.id} className={styles.listRow} data-testid={`text-draft-${draft.id}`}>
                <div className={styles.draftRow}>
                  {isReady && (
                    <label className={styles.draftSelectWrap}>
                      <input type="checkbox" className={styles.draftSelect} checked={checked} disabled={publishing}
                        onChange={({ target }) => {
                          const nextChecked = target.checked;
                          setSelection((current) => ({ ...current, [selectionKey]: nextChecked }));
                        }}
                        data-testid={`text-batch-select-${draft.id}`} aria-label={t('textBatch.selectLabel', { title })} />
                    </label>
                  )}
                  <button type="button" className="rowbtn" disabled={publishing}
                    onClick={() => router.push(`/seller?draft=${draft.id}&back=${encodeURIComponent(`/seller/text-input/review?input=${submission.inputId}`)}`)}>
                    <div className={frame.sourceBody} style={{ textAlign: 'left' }}>
                      <div className={`ts ${frame.sourceTitle}`}>{title}</div>
                      {price && <p className={frame.cap}><b className={`num ${styles.emphasis}`}>{formatAmount(price)} ₸</b>{draft.payload.unit ? ` / ${unitShort(draft.payload.unit)}` : ''}</p>}
                      {missing.length > 0 && <p className={styles.draftProblem}>{t('showcase.missing', { fields: missing.map((key) => t(key)).join(', ') })}</p>}
                    </div>
                    <span className="i-right" aria-hidden="true" style={{ display: 'inline-flex', color: 'var(--ink2)' }}><SellerIcon name="right" /></span>
                  </button>
                </div>
                {sourceSnippet && (
                  <p className={frame.cap} style={{ fontStyle: 'italic' }} data-testid={`draft-source-${draft.id}`}>
                    {t('textInput.sourceSnippetLabel', { quote: sourceSnippet })}
                  </p>
                )}
                {pending && (
                  <div role="status" className={styles.pendingDraft}>
                    <p className="c">{t('textUnified.draftPending')}</p>
                    <Link className={`btn btn-o ${styles.batchButton}`} href={confirmHref(pending)}>{t('availability.openConfirm')}</Link>
                  </div>
                )}
                {changed && <p className={styles.draftProblem}>{t('textUnified.changedDraft')}</p>}
                {choices && <p className={styles.draftProblem} data-testid="text-price-unready">{t('duplicates.unready')}</p>}
                {uncertain && <p className={styles.draftProblem} role="status" data-testid="text-uncertain-notice">{uncertain.message}</p>}
                {isReady && uncertain && !checked && <p className={`c c2 ${styles.batchMessage}`}>{t('textBatch.uncertainUnchecked')}</p>}
                {choices && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="text-price-choices">
                    <p className="c" style={{ color: 'var(--ink)' }}>{t('duplicates.choosePrice')}</p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {choices.map((choice) => (
                        <button key={choice} type="button" className={`chip ${frame.textChip}`} disabled={publishing} onClick={() => void choosePrice(draft, choice)}>
                          {formatAmount(choice)} ₸{draft.payload.unit ? ` / ${unitShort(draft.payload.unit)}` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {otherPacks && (
                  <p className="c c2" data-testid="text-other-pack">{t('duplicates.otherPack', {
                    cards: otherPacks.map((other) => (other.packLabel ? `${other.title} · ${other.packLabel}` : other.title)).join(', '),
                  })}</p>
                )}
              </article>
            );
          };

          if (decisionRows.length > 0 && readyRows.length > 0) {
            return (
              <>
                <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="text-review-needs-decision">
                  <h2 className={frame.sourceSectionLabel} style={{ margin: 0 }}>{t('textInput.needsDecisionSection', { count: decisionRows.length })}</h2>
                  <div className={styles.listCard}>{decisionRows.map(renderRow)}</div>
                </section>
                <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="text-review-ready">
                  <h2 className={frame.sourceSectionLabel} style={{ margin: 0 }}>{t('textInput.readySection', { count: readyRows.length })}</h2>
                  <div className={styles.listCard}>{readyRows.map(renderRow)}</div>
                </section>
              </>
            );
          }

          return (
            <div className={styles.listCard} data-testid={decisionRows.length > 0 ? 'text-review-needs-decision' : 'text-review-ready'}>
              {rows.map(renderRow)}
            </div>
          );
        })()}
        {heldCount > 0 && (
          <SellerTextHeld inputId={submission.inputId} held={submission.held} pendingChangeSetIds={submission.pricePendingChangeSetIds}
            confirmHref={confirmHref} publishing={publishing} chosen={chosen} pickedPrice={pickedPrice}
            changed={new Set(changedRows.held)} clashes={clashes}
            onChoose={(index, offerId) => setHeldSelection((current) => new Map(current).set(index, offerId))}
            onChoosePrice={(index, price) => {
              setPickedPrice((current) => new Map(current).set(index, price));
              setHeldSelection((current) => new Map(current).set(index, null));
            }} onChanged={reload} />
        )}
        {submission.availability.length > 0 && (
          <SellerTextAvailability locationId={submission.locationId} availability={submission.availability}
            pendingChangeSetIds={submission.pendingChangeSetIds} confirmHref={confirmHref} publishing={publishing}
            changed={new Set(changedRows.availability)} ticks={ticks}
            onToggle={(index, offerId, on) => {
              const current = ticks.get(index) ?? [];
              const selected = on ? [...current, offerId] : current.filter((id) => id !== offerId);
              setAvailabilitySelection((choices) => new Map(choices).set(index, selected));
            }} />
        )}
        {submission.skipped.length > 0 && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="text-skipped-block">
            <div className={frame.sourceSectionLabel}>{t('textInput.skippedTitle')}</div>
            {submission.skipped.map((item, index) => (
              <div key={`${item.label}-${index}`} className={`card ${frame.confirmCard}`}>
                <div className={`ts ${frame.sourceTitle}`}>{item.label}</div>
                <p className={frame.cap}>{item.reason}</p>
                {item.sourceQuote && <p className={frame.cap} style={{ fontStyle: 'italic' }}>{item.sourceQuote}</p>}
              </div>
            ))}
          </section>
        )}
        {submission.notices.length > 0 && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="text-notices-block">
            <div className={frame.sourceSectionLabel}>{t('textInput.noticesTitle')}</div>
            {submission.notices.map((notice, index) => <p key={`${notice}-${index}`} className="c c2">{notice}</p>)}
          </section>
        )}
        <Link className="btn btn-g w" href="/seller?tab=drafts">{t('textInput.toShowcase')}</Link>
        {!showPanel && publishError && <p className={styles.draftProblem} role="alert">{t(publishError)}</p>}
      </main>
      {showPanel && (
        <div className={`foot ${styles.proposalBar}`} data-testid="text-proposal-bar">
          <p className="c" role="status">{selectionSummary || t('textUnified.empty')}</p>
          {conflictQuotes.length > 0 && (
            <p className={styles.draftProblem} role="alert" data-testid="text-proposal-conflict">
              {t('textUnified.conflict', { rows: [...new Set(conflictQuotes)].map((quote) => `«${quote}»`).join(', ') })}
            </p>
          )}
          {count > TEXT_UNIFIED_ITEM_LIMIT && <p className={styles.draftProblem} role="alert">{t('textUnified.limit', { count: TEXT_UNIFIED_ITEM_LIMIT })}</p>}
          {publishError && <p className={styles.draftProblem} role="alert">{t(publishError)}</p>}
          <button type="button" className={`btn btn-p lg w ${styles.batchButton}`} data-testid="text-proposal-submit"
            disabled={count === 0 || publishing || conflictQuotes.length > 0 || count > TEXT_UNIFIED_ITEM_LIMIT}
            aria-busy={publishing || undefined} onClick={() => void prepareProposal()}>
            {publishing ? t('textUnified.preparing') : count > 0 ? t('textUnified.submit', { count }) : t('textUnified.submitEmpty')}
          </button>
        </div>
      )}
    </Phone>
  );
}
