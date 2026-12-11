'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { OfferDraftView } from '../../../modules/offers/drafts/offer-draft.contract';
import type { SellerChangeSetView } from '../../../modules/seller-input/contracts/seller-change-set.contract';
import type { SellerTextSubmissionView } from '../../../modules/seller-text-input/contracts/seller-text-input.contract';
import type { SellerView } from '../../../modules/sellers/contracts/seller.contract';
import { useI18n } from '../../../i18n/I18nProvider';
import type { MessageKey } from '../../../i18n/messages';
import { formatAmount } from '../../_components/format-amount';
import { Bar, Ic, LoadError, LoginRequired, Phone, Thumb } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { missingDraftFields } from './card-model';
import { availabilitySummary, SellerTextAvailability } from './SellerTextAvailability';
import { SellerTextHeld } from './SellerTextHeld';
import styles from './text-input.module.css';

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

export function textDraftPublishReturn(inputId: string, drafts: number, selected: number, held: number, availability: number) {
  const review = `/seller/text-input/review?input=${encodeURIComponent(inputId)}`;
  const hasRemaining = drafts > selected || held > 0 || availability > 0;
  return new URLSearchParams(hasRemaining ? { back: review } : { back: '/seller', review });
}

// seller-ai-text-real-parser §16: the review of one submission, recovered from the Seller's own server record (24 h)
// after a reload, navigation away or in a new tab.
export function SellerTextInputReviewScreen() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const inputId = useSearchParams().get('input');
  const [review, setReview] = useState<Review>({ kind: 'loading' });
  const [rawText, setRawText] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<'textBatch.conflictError' | 'textBatch.genericError' | null>(null);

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
        setPublishError(null);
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

  const rows = submission.drafts.map((draft) => {
    const missing = missingDraftFields(draft.payload);
    const uncertain = uncertainByDraft.get(draft.id);
    const price = draft.payload.price.trim();
    const choices = price ? undefined : choicesByDraft.get(draft.id);
    const selectionKey = `${draft.id}:${draft.updatedAt}`;
    const state = draftSelection({ missing, choices, locationId: submission.locationId, uncertain: Boolean(uncertain) });
    const isReady = state !== 'unavailable';
    return { draft, missing, uncertain, price, choices, selectionKey, isReady,
      checked: isReady && (selection[selectionKey] ?? (state === 'selected')) };
  });
  const ready = rows.filter((row) => row.isReady);
  const selected = ready.filter((row) => row.checked);
  const allSelected = ready.length === selected.length;
  const otherPrimary = heldCount > 0 || submission.availability.length > 0;

  async function preparePublication() {
    if (selected.length === 0 || publishing) return;
    setPublishing(true);
    setPublishError(null);
    try {
      const draftIds = selected.map(({ draft }) => draft.id);
      const response = await fetch(`/api/seller/text-input/${encodeURIComponent(submission.inputId)}/drafts/publish?locale=${locale}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftIds }),
      });
      if (response.status === 409) {
        setPublishError('textBatch.conflictError');
        return;
      }
      if (!response.ok) throw new Error('batch publication proposal');
      const { changeSet } = await response.json() as { changeSet: SellerChangeSetView };
      const params = textDraftPublishReturn(submission.inputId, submission.drafts.length, draftIds.length, heldCount, submission.availability.length);
      router.push(`/seller/change-sets/${encodeURIComponent(changeSet.id)}?${params}`);
    } catch {
      setPublishError('textBatch.genericError');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <Phone>
      {back}
      <main className={`body ${frame.list}`} data-testid="text-input-review">
        {submission.drafts.length > 0 && <p className={styles.reviewHint}>{t('textInput.checkDrafts')}</p>}
        {rawText ? (
          <>
            <div className={`c c2 ${styles.rawText}`} role="region" aria-label={t('textInput.label')} tabIndex={0} data-testid="text-review-raw">{rawText}</div>
            {submission.parser === 'real' && (
              <p className="c" role="note" data-testid="text-input-reminder">{t('textInput.reminder')}</p>
            )}
          </>
        ) : (
          <p className="c" role="note" data-testid="text-review-raw-unavailable">{t('textInput.rawTextUnavailable')}</p>
        )}
        {pointName && <p className="c c2" data-testid="text-review-point">{t('textInput.reviewFor', { name: pointName })}</p>}
        {submission.publishedDrafts > 0 && (
          <p className="c" role="status" data-testid="text-review-published">{t('textInput.publishedDrafts', { count: submission.publishedDrafts })}</p>
        )}
        {submission.deletedDrafts > 0 && (
          <p className="c" role="status" data-testid="text-review-deleted">{t('textInput.deletedDrafts', { count: submission.deletedDrafts })}</p>
        )}
        {summary && (
          <div className={`banner ${acted ? `ok ${frame.textSummaryOk}` : `gray ${frame.textSummaryNeutral}`}`} role="status" data-testid="text-review-summary">
            <p className="c" style={{ color: 'var(--ink)' }}>{summary}</p>
          </div>
        )}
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
        {rows.map(({ draft, missing, uncertain, price, choices, selectionKey, isReady, checked }) => {
          const otherPacks = notesByDraft.get(draft.id);
          const title = draft.payload.title.trim() || t('showcase.draftUntitled');
          return (
            <article key={draft.id} className={`card ${frame.confirmCard}`} data-testid={`text-draft-${draft.id}`}>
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
                  <Thumb photoUrl={null} />
                  <div className={frame.sourceBody} style={{ textAlign: 'left' }}>
                    <div className={`ts ${frame.sourceTitle}`}>{title}</div>
                    {price && <p className={frame.cap}><b className={`num ${styles.emphasis}`}>{formatAmount(price)} ₸</b>{draft.payload.unit ? ` / ${unitShort(draft.payload.unit)}` : ''}</p>}
                    {missing.length > 0 && <p className={styles.draftProblem}>{t('showcase.missing', { fields: missing.map((key) => t(key)).join(', ') })}</p>}
                  </div>
                  <span className="i-right" aria-hidden="true" style={{ display: 'inline-flex', color: 'var(--ink2)' }}><SellerIcon name="right" /></span>
                </button>
              </div>
              {choices && <span className={`${frame.pointBadge} ${frame.pointBadgeWarn}`} style={{ alignSelf: 'flex-start' }} data-testid="text-price-unready"><Ic name="alert" />{t('duplicates.unready')}</span>}
              {uncertain && <p className={styles.draftProblem} role="status" data-testid="text-uncertain-notice">{uncertain.message}</p>}
              {isReady && uncertain && !checked && <p className={`c c2 ${styles.batchMessage}`}>{t('textBatch.uncertainUnchecked')}</p>}
              {choices && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="text-price-choices">
                  <p className="c" style={{ color: 'var(--ink)' }}>{t('duplicates.choosePrice')}</p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {choices.map((choice) => (
                      <button key={choice} type="button" className={`chip ${frame.textChip}`} onClick={() => void choosePrice(draft, choice)}>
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
        })}
        {ready.length > 0 && (
          <>
            {publishError && <p className={styles.draftProblem} role="alert">{t(publishError)}</p>}
            {publishError === 'textBatch.conflictError' && (
              <button type="button" className={`btn btn-g ${styles.batchButton}`} onClick={reload}>{t('textBatch.refresh')}</button>
            )}
            <button type="button" data-testid="text-drafts-batch-publish" className={`btn ${otherPrimary ? 'btn-o' : 'btn-p'} lg w ${styles.batchButton}`}
              disabled={selected.length === 0 || publishing || publishError === 'textBatch.conflictError'}
              aria-busy={publishing} onClick={() => void preparePublication()}>
              {publishing ? t('textBatch.publishing') : selected.length > 0 ? t('textBatch.publish', { count: selected.length }) : t('textBatch.publishEmpty')}
            </button>
          </>
        )}
        {heldCount > 0 && (
          <SellerTextHeld inputId={submission.inputId} held={submission.held} pendingChangeSetIds={submission.pricePendingChangeSetIds}
            stickyAction={submission.availability.length === 0} onChanged={reload} onRefresh={() => setAttempt((value) => value + 1)} />
        )}
        {submission.availability.length > 0 && (
          <SellerTextAvailability inputId={submission.inputId} locationId={submission.locationId}
            availability={submission.availability} pendingChangeSetIds={submission.pendingChangeSetIds} />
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
      </main>
    </Phone>
  );
}
