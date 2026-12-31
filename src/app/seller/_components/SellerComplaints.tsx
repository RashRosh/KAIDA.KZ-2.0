'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SellerComplaint, SellerComplaintsView, SellerRating } from '../../../modules/seller-rating/contracts/seller-rating.contract';
import { RATING_RULES } from '../../../modules/seller-rating/domain/seller-rating';
import { pluralForm } from '../../../i18n/format';
import type { MessageKey } from '../../../i18n/keys';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { Bar, LoadError, LoginRequired, Phone, SkeletonRows, Toast, TOAST_MS } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import css from './complaints.module.css';

type State = { kind: 'loading' } | { kind: 'guest' } | { kind: 'error' } | { kind: 'ready'; view: SellerComplaintsView };

async function loadComplaints(): Promise<State> {
  const response = await fetch('/api/seller/complaints', { cache: 'no-store' });
  if (response.status === 401) return { kind: 'guest' };
  if (!response.ok) throw new Error('complaints');
  return { kind: 'ready', view: (await response.json()) as SellerComplaintsView };
}

function useComplaints(enabled = true) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadComplaints().then((next) => { if (alive) setState(next); }, () => { if (alive) setState({ kind: 'error' }); });
    return () => { alive = false; };
  }, [enabled, attempt]);
  const reload = useCallback(() => { setState({ kind: 'loading' }); setAttempt((v) => v + 1); }, []);
  return { state, reload, setState };
}

function dateTime(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

// UI-23-01: never display «0 из 5»; clearly distinguish 0 ratings, 1..(min-1) progress, and >=min active rating.
export function ratingDisplaySpec(rating: SellerRating): {
  key: MessageKey;
  params?: Record<string, string | number>;
} {
  if (rating.shown && rating.sharePercent !== null) {
    return { key: 'complaints.ratingShare', params: { share: rating.sharePercent, count: rating.count } };
  }
  if (rating.count <= 0) {
    return { key: 'complaints.ratingNone' };
  }
  return {
    key: `complaints.ratingProgress.${pluralForm(rating.count)}` as MessageKey,
    params: { count: rating.count, min: RATING_RULES.minCountToShow },
  };
}

export function RatingLine({ rating }: { rating: SellerRating }) {
  const { t } = useSellerI18n();
  const spec = ratingDisplaySpec(rating);
  return (
    <p className={css.value} data-testid="seller-rating-value">
      {t(spec.key, spec.params)}
    </p>
  );
}

function statusOf(complaint: SellerComplaint): { key: MessageKey; tone: string; icon: 'checkCircle' | 'clock' | 'alert' } {
  if (complaint.awaitingOperator) return { key: 'complaints.repliedDisagree', tone: css.wait!, icon: 'clock' };
  if (complaint.counted) {
    if (complaint.reply?.kind === 'fixed') return { key: 'complaints.repliedFixed', tone: css.ok!, icon: 'checkCircle' };
    if (complaint.reply?.kind === 'disagree') return { key: 'complaints.disagreeCounted', tone: css.ok!, icon: 'checkCircle' };
    return { key: 'complaints.expired', tone: css.ok!, icon: 'checkCircle' };
  }
  if (complaint.reply?.kind === 'disagree') return { key: complaint.autoRejected ? 'complaints.disagreeNotCounted' : 'complaints.disagreeRejected', tone: css.muted!, icon: 'alert' };
  return { key: 'complaints.notCounted', tone: css.muted!, icon: 'alert' };
}

function ComplaintItem({ complaint, onReplied }: { complaint: SellerComplaint; onReplied: () => void }) {
  const { locale, t } = useSellerI18n();
  const [choice, setChoice] = useState<'fixed' | 'disagree' | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const pending = useRef(false);
  async function send() {
    if (!choice || pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/seller/complaints/${complaint.id}/reply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ reply: choice, comment }),
      });
      if (response.status === 409) { setError('complaints.replyClosed'); return; }
      if (!response.ok) throw new Error('reply');
      onReplied();
    } catch {
      setError('complaints.replyError');
    } finally {
      pending.current = false; setBusy(false);
    }
  }
  const status = complaint.state === 'awaiting' ? null : statusOf(complaint);
  return (
    <article className={css.item} data-testid={`complaint-${complaint.id}`}>
      <p className={css.kicker}>{t('complaints.reasonLabel')}</p>
      <p className={css.reason}><SellerIcon name="alert" size={16} />{t(`complaints.reason.${complaint.reason}` as MessageKey)}</p>
      <p className={css.meta}>{complaint.title}{complaint.locationName ? ` · ${complaint.locationName}` : ''} · {dateTime(complaint.at, locale)}</p>
      {complaint.cardId && (
        <Link className={css.openCard} href={`/seller?card=${complaint.cardId}&back=${encodeURIComponent('/seller/complaints')}`} data-testid="complaint-open-card">
          <span>{t('complaints.openCard')}</span><SellerIcon name="right" size={18} />
        </Link>
      )}
      {status ? (
        <p className={`${css.status} ${status.tone}`}><SellerIcon name={status.icon} size={20} />{t(status.key)}</p>
      ) : (
        <>
          <p className={css.deadline}>{t('complaints.deadline', { time: dateTime(complaint.deadline, locale) })}</p>
          {choice ? (
            <div className={css.confirm} role="group" aria-label={t(choice === 'fixed' ? 'complaints.fixed' : 'complaints.disagree')}>
              <p><b>{t(choice === 'fixed' ? 'complaints.fixed' : 'complaints.disagree')}.</b> {t(choice === 'fixed' ? 'complaints.fixedHint' : 'complaints.disagreeHint')}</p>
              <label htmlFor={`reply-comment-${complaint.id}`}>{t('complaints.comment')}</label>
              <textarea id={`reply-comment-${complaint.id}`} maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} disabled={busy} />
              <p>{t('complaints.final')}</p>
              <div className={css.actions}>
                <button type="button" className="btn btn-p" disabled={busy} onClick={() => void send()} data-testid="complaint-send">{busy ? <span className="spin" /> : null}{t('complaints.send')}</button>
                <button type="button" className="btn btn-o" disabled={busy} onClick={() => { setChoice(null); setComment(''); setError(null); }}>{t('complaints.cancel')}</button>
              </div>
            </div>
          ) : (
            <div className={css.actions}>
              <button type="button" className="btn btn-o" onClick={() => setChoice('fixed')} data-testid="complaint-fixed">{t('complaints.fixed')}</button>
              <button type="button" className="btn btn-o" onClick={() => setChoice('disagree')} data-testid="complaint-disagree">{t('complaints.disagree')}</button>
            </div>
          )}
          {error && <p role="alert" className="emsg">{t(error)}</p>}
        </>
      )}
    </article>
  );
}

// seller-rating 2a §3.4/§3.7: complaints from verified buyers, a reply within 72 hours, and the seller's own rating.
export function SellerComplaints() {
  const { t } = useSellerI18n();
  const router = useRouter();
  const params = useSearchParams();
  const noticeKind = params.get('notice');
  const backHref = params.get('from') === 'more' ? '/seller/more' : '/seller';
  const { state, reload } = useComplaints();
  const [notice, setNotice] = useState<MessageKey | null>(null);

  useEffect(() => {
    if (!noticeKind) return;
    const timer = window.setTimeout(() => {
      switch (noticeKind) {
        case 'updated': setNotice('showcase.updated'); break;
        case 'disabled': setNotice('notice.disabled'); break;
        case 'enabled': setNotice('notice.enabled'); break;
        default: setNotice('notice.updated');
      }
      router.replace('/seller/complaints', { scroll: false });
      reload();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [noticeKind, reload, router]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return (
    <Phone>
      <Bar title={t('complaints.title')} onBack={() => router.push(backHref)} backLabel={t('editor.back')} />
      {state.kind === 'guest' ? <LoginRequired /> : (
        <main className={`body ${frame.list}`} data-testid="seller-complaints">
          {state.kind === 'loading' && <SkeletonRows />}
          {state.kind === 'error' && <LoadError title={t('complaints.loadError')} onRetry={reload} />}
          {state.kind === 'ready' && (() => {
            const { view } = state;
            const awaiting = view.complaints.filter((c) => c.state === 'awaiting');
            const done = view.complaints.filter((c) => c.state !== 'awaiting');
            return (
              <>
                {view.checkCards !== null && <div className={`${frame.notice} ${frame.noticeWarn}`} data-testid="complaints-check-cards"><SellerIcon name="alert" /><p className={css.note} style={{ color: 'var(--ink)' }}>{t('complaints.checkCards', { count: view.checkCards })}</p></div>}
                {view.complaints.length === 0 ? (
                  <div className={frame.empty} data-testid="complaints-empty">
                    <span style={{ color: 'var(--success)' }}><SellerIcon name="checkCircle" size={48} /></span>
                    <h2>{t('complaints.emptyTitle')}</h2>
                    <p>{t('complaints.emptyText')}</p>
                  </div>
                ) : null}
                {awaiting.length > 0 && <h2 className={css.section}>{t('complaints.awaiting', { count: awaiting.length })}</h2>}
                {awaiting.map((c) => <ComplaintItem key={c.id} complaint={c} onReplied={reload} />)}
                {view.complaints.length > 0 && (
                  <div className={frame.notice} data-testid="complaints-privacy">
                    <SellerIcon name="shield" />
                    <p className={css.note} style={{ color: 'var(--ink)' }}>{t('complaints.privacy')}</p>
                  </div>
                )}
                {done.length > 0 && <h2 className={css.section}>{t('complaints.done')}</h2>}
                {done.map((c) => <ComplaintItem key={c.id} complaint={c} onReplied={reload} />)}
                <section className={css.rating} aria-label={t('complaints.rating')}>
                  <h2>{t('complaints.rating')}</h2>
                  <RatingLine rating={view.rating} />
                  <p className={css.note}>{t('complaints.ratingNote')}</p>
                </section>
              </>
            );
          })()}
        </main>
      )}
      {notice && <Toast>{t(notice)}</Toast>}
      <Nav active="more" />
    </Phone>
  );
}

// S01 task: shown only while some complaint waits for the seller's reply.
export function ComplaintsTask({ enabled }: { enabled: boolean }) {
  const { t } = useSellerI18n();
  const { state } = useComplaints(enabled);
  if (!enabled || state.kind !== 'ready' || state.view.awaitingCount === 0) return null;
  return (
    <div className={`${frame.notice} ${frame.noticeWarn} ${frame.task} ${css.taskCard}`} data-testid="complaints-task">
      <div>
        <SellerIcon name="alert" />
        <div className={frame.taskText}>
          <b>{t('complaints.taskTitle')}</b>
          <p className={css.taskLine}>{t('complaints.taskCount', { count: state.view.awaitingCount })}</p>
        </div>
      </div>
      <Link className={css.taskOpen} href="/seller/complaints" aria-label={t('complaints.taskAction')} data-testid="complaints-task-open">
        <SellerIcon name="right" />
      </Link>
    </div>
  );
}
