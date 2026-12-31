'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { OperatorReport, ReportPage, ReportReason, ResolveReport } from '@/modules/moderation/contracts/report.contract';
import { REMOVAL_REASONS, type RemovalReason } from '@/modules/moderation/contracts/moderation.contract';
import { RatingFlags } from './RatingFlags';
import { ReportEvidence } from '../../_components/ReportEvidence';
import { Bar, Phone, Radio, SkeletonRows } from '../../seller/_kaida/ui';
import '../../_components/report.css';

const REASONS: Record<ReportReason, string> = {
  out_of_stock: 'Товара не было',
  price_mismatch: 'Цена другая',
  photo_mismatch: 'Не как на фото',
  point_closed: 'Точка закрыта',
  description_wrong: 'Неверное описание',
  other: 'Другое',
};
const REMOVALS: Record<RemovalReason, string> = {
  prohibited_item: 'Товар нельзя размещать',
  photo_mismatch: 'Фото не соответствует товару',
  contacts_or_ads: 'Контакты или реклама',
  other: 'Другое',
};
const OUTCOMES: Record<ResolveReport['disposition'], string> = {
  removed: 'Карточка снята',
  already_removed: 'Карточка уже была снята',
  returned: 'Карточка возвращена',
  no_action: 'Без снятия карточки',
};
const DECISIONS: Record<ResolveReport['disposition'], string> = {
  removed: 'Снять карточку',
  already_removed: 'Уже снята · закрыть жалобу',
  returned: 'Вернуть карточку',
  no_action: 'Без снятия',
};
const CONSEQUENCES: Record<ResolveReport['disposition'], string> = {
  removed: 'Жалоба подтвердилась. Карточка уйдёт с витрины во всех точках, продавец увидит причину.',
  already_removed: 'Карточка уже не на витрине. Жалоба закроется.',
  returned: 'Карточка вернётся на витрину. Нужно обоснование.',
  no_action: 'Жалоба не подтвердилась, карточка остаётся. Нужно обоснование.',
};

export const REPORT_COMPARE_HEADERS = {
  snapshot: 'При жалобе',
  live: 'Сейчас',
} as const;

export const REPORT_NOTE_METADATA = {
  seller: {
    label: 'Пояснение для продавца · необязательно',
    hint: 'Увидит продавец. Не включайте имя, телефон и другие личные данные покупателя.',
  },
  internalOptional: {
    label: 'Внутренняя заметка (только для оператора) · необязательно',
    hint: 'Видно только операторам. Не включайте личные данные покупателя.',
  },
  internalRequired: {
    label: 'Внутренняя заметка (только для оператора)',
    hint: 'Видно только операторам. Не включайте личные данные покупателя.',
  },
  ratingExclusion: {
    label: 'Внутренняя заметка (только для оператора)',
    hint: 'Видно только операторам. Решение записывается в журнал и не отменяется. Не включайте личные данные покупателя.',
  },
} as const;

export const RATING_EXCLUSION_IMPACT = {
  changes: 'В рейтинге: эта жалоба перестанет учитываться в расчёте рейтинга продавца.',
  unchanged: 'Без изменений: статус карточки на витрине и статус самой жалобы не изменятся.',
} as const;

function cardState(report: OperatorReport) {
  return report.current?.removal ? 'Снята оператором' : report.current?.available ? 'На витрине' : 'Недоступна покупателям';
}
function laterEvent(report: OperatorReport) {
  return report.laterCardEvent && (
    <p className="c">{report.laterCardEvent.kind === 'returned' ? 'Позднее возвращена оператором' : 'Позднее опубликована продавцом'} · {time(report.laterCardEvent.at)}</p>
  );
}
function ratingText(report: OperatorReport) {
  if (report.rating.excluded) return 'не учитывается — исключена оператором';
  const reply = report.sellerReply?.kind;
  if (reply === 'fixed') return 'учитывается — продавец признал и исправил';
  if (reply === 'disagree') {
    if (report.disposition === 'removed' || report.disposition === 'already_removed') return 'учитывается — жалоба подтвердилась';
    if (!report.rating.visitSignal) return 'не учитывается — продавец не согласен, а у покупателя не было маршрута или звонка';
    if (!report.closedAt) return 'не учитывается, пока вы не примете решение';
    return 'не учитывается — жалоба не подтвердилась';
  }
  return 'учтётся, если продавец не ответит за 72 часа';
}
const time = (v: string) => new Intl.DateTimeFormat('ru-KZ', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(v));

export function OperatorReports() {
  const router = useRouter();
  const [tab, setTab] = useState<'open' | 'closed' | 'rating'>('open');
  const [page, setPage] = useState<ReportPage | null>(null);
  const [report, setReport] = useState<OperatorReport | null>(null);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState<{ field: 'reason' | 'rationale' | 'exclude'; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<ResolveReport['disposition'] | 'exclude' | null>(null);
  const [reason, setReason] = useState<RemovalReason | null>(null);
  const [comment, setComment] = useState('');
  const [rationale, setRationale] = useState('');

  const pending = useRef(false);
  const alive = useRef(true);
  const heading = useRef<HTMLDivElement>(null);
  const firstReasonRef = useRef<HTMLInputElement>(null);
  const rationaleRef = useRef<HTMLTextAreaElement>(null);
  const excludeRationaleRef = useRef<HTMLTextAreaElement>(null);
  const excludeTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreExcludeFocus = useRef(false);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    if (tab === 'rating') return () => controller.abort();
    void (async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/operator/reports?state=${tab}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw Error('list');
        const data = await response.json() as ReportPage;
        if (!controller.signal.aborted) { setPage(data); setError(''); }
      } catch {
        if (!controller.signal.aborted) setError('Не удалось открыть жалобы. Повторите.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [tab, attempt]);

  useEffect(() => {
    if (mode === 'exclude') {
      excludeRationaleRef.current?.focus();
      return;
    }
    if (restoreExcludeFocus.current && mode === null) {
      restoreExcludeFocus.current = false;
      excludeTriggerRef.current?.focus();
      return;
    }
    heading.current?.focus();
  }, [report?.id, mode]);

  async function open(id: string) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setFieldError(null);
    try {
      const response = await fetch(`/api/operator/reports/${id}`, { cache: 'no-store' });
      if (!response.ok) throw Error('read');
      const data = await response.json() as { report: OperatorReport };
      if (alive.current) { setReport(data.report); setMode(null); }
    } catch {
      if (alive.current) setError('Не удалось открыть жалобу. Повторите.');
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function more() {
    if (!page || pending.current) return;
    pending.current = true; setBusy(true);
    try {
      const response = await fetch(`/api/operator/reports?state=${tab}&offset=${page.rows.length}`, { cache: 'no-store' });
      if (!response.ok) throw Error('list');
      const data = await response.json() as ReportPage;
      if (alive.current) setPage({ ...data, rows: [...page.rows, ...data.rows] });
    } catch {
      if (alive.current) setError('Не удалось загрузить жалобы. Повторите.');
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function exclude() {
    if (!report || pending.current) return;
    if (!rationale.trim()) {
      setError('');
      setFieldError({ field: 'exclude', message: 'Укажите внутреннюю причину исключения из рейтинга.' });
      excludeRationaleRef.current?.focus();
      return;
    }
    pending.current = true; setBusy(true); setError(''); setFieldError(null);
    try {
      const response = await fetch(`/api/operator/reports/${report.id}/rating-exclusion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rationale }),
        cache: 'no-store',
      });
      const data = await response.json() as { report?: OperatorReport };
      if (!alive.current) return;
      if (!response.ok || !data.report) throw Error('exclude');
      setReport(data.report);
      setMode(null);
    } catch {
      if (alive.current) setError('Не удалось записать решение. Повторите действие.');
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function decide() {
    if (mode === 'exclude') { await exclude(); return; }
    if (!report?.current || !mode || pending.current) return;
    if (mode === 'removed' && !reason) {
      setError('');
      setFieldError({ field: 'reason', message: 'Выберите причину снятия.' });
      firstReasonRef.current?.focus();
      return;
    }
    if (['returned', 'no_action'].includes(mode) && !rationale.trim()) {
      setError('');
      setFieldError({ field: 'rationale', message: 'Укажите внутреннее обоснование решения.' });
      rationaleRef.current?.focus();
      return;
    }
    const input: ResolveReport = {
      token: report.current.token,
      disposition: mode,
      reason: mode === 'removed' ? reason : null,
      sellerComment: mode === 'removed' ? comment : '',
      rationale,
    };
    pending.current = true; setBusy(true); setError(''); setFieldError(null);
    try {
      const response = await fetch(`/api/operator/reports/${report.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        cache: 'no-store',
      });
      const data = await response.json() as { report?: OperatorReport; error?: { code: string } };
      if (!alive.current) return;
      if (response.status === 409) {
        setError('Карточка или решение уже изменились. Обновите жалобу и проверьте данные.');
        return;
      }
      if (!response.ok || !data.report) throw Error('resolve');
      setReport(data.report);
      setMode(null);
      setAttempt((v) => v + 1);
    } catch {
      if (alive.current) setError('Не удалось записать решение. Повторите действие.');
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function back() {
    setError('');
    setFieldError(null);
    if (mode === 'exclude') {
      restoreExcludeFocus.current = true;
      setMode(null);
    } else if (mode) {
      setMode(null);
    } else {
      setReport(null);
    }
  }

  function choose(next: ResolveReport['disposition'] | 'exclude' | null) {
    if (mode === 'exclude' && next === null) restoreExcludeFocus.current = true;
    setMode(next);
    setReason(null);
    setComment('');
    setRationale('');
    setError('');
    setFieldError(null);
  }

  const disputed = report?.sellerReply?.kind === 'disagree';
  const changed = !!report?.current && report.current.evidence.version !== report.evidence.version;
  const point = report?.evidence.points.find((p) => p.offerId === report.evidence.offerId);
  const options: ResolveReport['disposition'][] = report?.current?.removal
    ? ['already_removed', 'returned', 'no_action']
    : ['removed', 'no_action'];

  function consequence(o: ResolveReport['disposition']) {
    const counts = o === 'removed' || o === 'already_removed';
    const rating = report?.rating.countable && !report.rating.excluded && disputed && report.rating.visitSignal
      ? (counts ? ' Жалоба учтётся в рейтинге.' : ' Жалоба не учтётся в рейтинге.')
      : '';
    return CONSEQUENCES[o] + rating;
  }

  return (
    <Phone>
      <div className="report-flow" style={{ display: 'contents' }}>
        <div ref={heading} tabIndex={-1}>
          <Bar title={report ? 'Жалоба' : 'Жалобы'} onBack={report ? back : () => router.push('/operator')} backDisabled={busy} />
        </div>
        <main className="body" style={{ gap: 14 }}>
          {!report ? (
            <>
              <div className="tabs">
                <button type="button" className="btn btn-g" aria-pressed={tab === 'open'} onClick={() => { setPage(null); setTab('open'); }}>Открытые · {page?.openCount ?? '…'}</button>
                <button type="button" className="btn btn-g" aria-pressed={tab === 'closed'} onClick={() => { setPage(null); setTab('closed'); }}>Закрытые</button>
                <button type="button" className="btn btn-g" aria-pressed={tab === 'rating'} onClick={() => setTab('rating')} data-testid="operator-rating-tab">Рейтинг</button>
              </div>
              {tab === 'rating' ? <RatingFlags /> : (
                <>
                  <p className="c">{tab === 'open' ? 'Сначала споры продавцов, затем самые ранние' : 'Сначала самые ранние'}</p>
                  {loading ? <SkeletonRows /> : page?.rows.length === 0 ? <p className="t">Жалоб нет</p> : page?.rows.map((row) => (
                    <article key={row.id} className="report-panel">
                      <span className="c">{row.closedAt ? 'Закрыта' : 'Открыта'} · {time(row.at)}</span>
                      {!row.isVerified && <span className="report-unverified" data-testid="report-unverified-badge">Без входа · только на проверку</span>}
                      {row.disputed && <span className="report-unverified report-disputed" data-testid="report-disputed-badge">Спор продавца</span>}
                      <ReportEvidence evidence={row.evidence} reportId={row.id} compact />
                      <b>{REASONS[row.reason]}</b>{row.disposition && <p>{OUTCOMES[row.disposition]}</p>}
                      <button type="button" className="btn btn-o w" disabled={busy} onClick={() => void open(row.id)}>Рассмотреть</button>
                    </article>
                  ))}
                  {page?.hasMore && <button type="button" className="btn btn-o w" disabled={busy} onClick={() => void more()}>Показать ещё</button>}
                </>
              )}
            </>
          ) : (
            <>
              <section className="report-panel" aria-label="Суть жалобы" data-testid="report-summary">
                <div className="report-chips">
                  <span className="report-unverified">{report.closedAt ? 'Закрыта' : 'Открыта'} · {time(report.at)}</span>
                  {disputed && <span className="report-unverified report-disputed" data-testid="report-disputed-badge">Спор продавца</span>}
                  {!report.isVerified && <span className="report-unverified" data-testid="report-unverified-badge">Без входа · только на проверку</span>}
                </div>
                <h2 className="h2">{REASONS[report.reason]}</h2>
                <p className="c">{report.evidence.title}{point && <> · {point.name}</>}</p>
                {report.photoId && <p className="c">Спорное фото: {report.evidence.photoIds.indexOf(report.photoId) + 1}</p>}
              </section>

              {report.rating.countable && (
                <section className="report-panel" aria-label="Влияние на рейтинг" data-testid="report-rating">
                  <h2 className="h3">Рейтинг продавца (отдельно от карточки)</h2>
                  <p className="t"><b>Статус в рейтинге:</b> {ratingText(report)}</p>
                  <p className="c">{RATING_EXCLUSION_IMPACT.unchanged}</p>
                  {!report.rating.excluded && mode !== 'exclude' && (
                    <button
                      ref={excludeTriggerRef}
                      type="button"
                      className="btn btn-o w"
                      disabled={busy}
                      onClick={() => choose('exclude')}
                      data-testid="report-exclude"
                    >
                      Не учитывать в рейтинге
                    </button>
                  )}
                </section>
              )}

              {report.closedAt && (
                <section className="report-panel" aria-label="Исторический итог">
                  <h2 className="h2">{OUTCOMES[report.disposition!]}</h2>
                  <p className="c">Итог рассмотрения на {time(report.closedAt)}</p>
                  {report.rationale && <p className="t">{report.rationale}</p>}
                  <p className="c">Возврат или повторная публикация не открывают жалобу заново.</p>
                </section>
              )}

              <section className="report-panel" aria-label="Позиции сторон">
                <h2 className="h3">Что говорят стороны</h2>
                <section className="report-quote" aria-label="Сообщение покупателя">
                  <p className="c">Покупатель · {time(report.at)}</p>
                  <p className="t">{report.text || 'Без комментария'}</p>
                  <p className="c">Продавец этого не видит</p>
                </section>
                {report.sellerReply ? (
                  <section className="report-quote" aria-label="Ответ продавца" data-testid="report-seller-reply">
                    <p className="c">Продавец · {time(report.sellerReply.at)}</p>
                    <p className="t"><b>{report.sellerReply.kind === 'fixed' ? 'Исправил карточку' : 'Не согласен'}</b></p>
                    {report.sellerReply.comment && <p className="t">{report.sellerReply.comment}</p>}
                  </section>
                ) : (
                  <section className="report-quote" aria-label="Ответ продавца">
                    <p className="c">Продавец</p>
                    <p className="t">Не ответил</p>
                  </section>
                )}
              </section>

              {changed && (
                <p className="report-privacy">Карточка изменена после жалобы. Сравните «{REPORT_COMPARE_HEADERS.snapshot}» и «{REPORT_COMPARE_HEADERS.live}».</p>
              )}
              <div className="report-compare" data-testid="report-compare">
                <section className="report-panel" aria-label={REPORT_COMPARE_HEADERS.snapshot}>
                  <h3 className="ts" style={{ margin: 0 }}>{REPORT_COMPARE_HEADERS.snapshot} · {time(report.at)}</h3>
                  <ReportEvidence evidence={report.evidence} reportId={report.id} />
                </section>
                <section className="report-panel" aria-label={REPORT_COMPARE_HEADERS.live}>
                  <h3 className="ts" style={{ margin: 0 }}>{REPORT_COMPARE_HEADERS.live}</h3>
                  {report.current ? (
                    <>
                      <ReportEvidence evidence={report.current.evidence} />
                      <p className="c">{cardState(report)} · {changed ? 'изменена после жалобы' : 'не менялась после жалобы'}</p>
                    </>
                  ) : (
                    <p className="c">Текущие данные недоступны. Обновите.</p>
                  )}
                  {laterEvent(report)}
                </section>
              </div>

              {mode === 'exclude' && (
                <section className="report-panel" aria-label="Подтверждение исключения из рейтинга">
                  <h2 className="h3">Не учитывать в рейтинге</h2>
                  <div className="report-advice" data-testid="report-exclude-impact">
                    <p style={{ margin: '0 0 4px' }}><b>Что изменится:</b> {RATING_EXCLUSION_IMPACT.changes}</p>
                    <p style={{ margin: 0 }}><b>Что останется без изменений:</b> {RATING_EXCLUSION_IMPACT.unchanged}</p>
                  </div>
                  <div className="fld">
                    <label htmlFor="report-rating-rationale">{REPORT_NOTE_METADATA.ratingExclusion.label}</label>
                    <textarea
                      ref={excludeRationaleRef}
                      id="report-rating-rationale"
                      className={fieldError?.field === 'exclude' ? 'er' : undefined}
                      maxLength={300}
                      value={rationale}
                      onChange={(e) => {
                        setRationale(e.target.value);
                        if (fieldError?.field === 'exclude') setFieldError(null);
                      }}
                      disabled={busy}
                      aria-invalid={fieldError?.field === 'exclude' ? true : undefined}
                      aria-describedby={[
                        'report-rating-rationale-hint',
                        fieldError?.field === 'exclude' ? 'report-rating-rationale-error' : null,
                      ].filter(Boolean).join(' ')}
                    />
                    <p id="report-rating-rationale-hint" className="c">{REPORT_NOTE_METADATA.ratingExclusion.hint}</p>
                    {fieldError?.field === 'exclude' && (
                      <p id="report-rating-rationale-error" role="alert" className="emsg">{fieldError.message}</p>
                    )}
                  </div>
                  <button type="button" className="btn btn-g report-link" disabled={busy} onClick={() => choose(null)}>Отмена</button>
                </section>
              )}

              {!report.closedAt && report.current && mode !== 'exclude' && (
                <section className="report-panel" aria-label="Решение">
                  <h2 className="h3">Решение по карточке</h2>
                  {options.map((o) => (
                    <div key={o}>
                      <label className="report-option">
                        <input type="radio" className="cbx" name="report-decision" checked={mode === o} onChange={() => choose(o)} disabled={busy} />
                        <Radio on={mode === o} />
                        <span><b>{DECISIONS[o]}</b><span className="c">{consequence(o)}</span></span>
                      </label>
                      {mode === o && (
                        <div className="report-option-body">
                          {o === 'removed' ? (
                            <>
                              <fieldset className="fld" style={{ border: 0, padding: 0, margin: 0 }}>
                                <legend className="t">Причина снятия (увидит продавец)</legend>
                                {REMOVAL_REASONS.map((r, index) => (
                                  <label key={r} className="li" style={{ minHeight: 48, position: 'relative' }}>
                                    <input
                                      ref={index === 0 ? firstReasonRef : undefined}
                                      type="radio"
                                      className="cbx"
                                      name="report-removal"
                                      checked={reason === r}
                                      onChange={() => {
                                        setReason(r);
                                        if (fieldError?.field === 'reason') setFieldError(null);
                                      }}
                                    />
                                    <Radio on={reason === r} />
                                    <span>{REMOVALS[r]}</span>
                                  </label>
                                ))}
                                {fieldError?.field === 'reason' && (
                                  <p id="report-removal-reason-error" role="alert" className="emsg">{fieldError.message}</p>
                                )}
                              </fieldset>
                              <div className="fld">
                                <label htmlFor="seller-report-comment">{REPORT_NOTE_METADATA.seller.label}</label>
                                <textarea
                                  id="seller-report-comment"
                                  maxLength={300}
                                  value={comment}
                                  onChange={(e) => setComment(e.target.value)}
                                  disabled={busy}
                                  aria-describedby="seller-report-comment-hint"
                                />
                                <p id="seller-report-comment-hint" className="c">{REPORT_NOTE_METADATA.seller.hint}</p>
                              </div>
                            </>
                          ) : (
                            <div className="fld">
                              <label htmlFor="report-rationale">
                                {o === 'already_removed'
                                  ? REPORT_NOTE_METADATA.internalOptional.label
                                  : REPORT_NOTE_METADATA.internalRequired.label}
                              </label>
                              <textarea
                                ref={rationaleRef}
                                id="report-rationale"
                                className={fieldError?.field === 'rationale' ? 'er' : undefined}
                                maxLength={300}
                                value={rationale}
                                onChange={(e) => {
                                  setRationale(e.target.value);
                                  if (fieldError?.field === 'rationale') setFieldError(null);
                                }}
                                disabled={busy}
                                aria-invalid={fieldError?.field === 'rationale' ? true : undefined}
                                aria-describedby={[
                                  'report-rationale-hint',
                                  fieldError?.field === 'rationale' ? 'report-rationale-error' : null,
                                ].filter(Boolean).join(' ')}
                              />
                              <p id="report-rationale-hint" className="c">
                                {o === 'already_removed'
                                  ? REPORT_NOTE_METADATA.internalOptional.hint
                                  : REPORT_NOTE_METADATA.internalRequired.hint}
                              </p>
                              {fieldError?.field === 'rationale' && (
                                <p id="report-rationale-error" role="alert" className="emsg">{fieldError.message}</p>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </section>
              )}

              {report.closedAt && <Link className="btn btn-o w" href={`/operator?card=${report.evidence.cardId}`}>Открыть текущую карточку</Link>}
              <button type="button" className="btn btn-g w" disabled={busy} onClick={() => void open(report.id)}>Обновить жалобу</button>
            </>
          )}
          {error && <p role="alert" className="emsg">{error}</p>}
          {!report && error && <button type="button" className="btn btn-o" onClick={() => setAttempt((v) => v + 1)}>Повторить</button>}
        </main>
        {report && mode === 'exclude' && (
          <footer className="foot">
            <button type="button" className="btn btn-p w" disabled={busy} onClick={() => void decide()} data-testid="report-exclude-confirm">Не учитывать и записать</button>
          </footer>
        )}
        {report && mode !== 'exclude' && !report.closedAt && report.current && (
          <footer className="foot">
            <button type="button" className={`btn ${mode === 'removed' ? 'btn-d' : 'btn-p'} w`} disabled={busy || !mode} onClick={() => void decide()}>
              {!mode ? 'Выберите решение' : mode === 'removed' ? 'Снять карточку и закрыть жалобу' : 'Подтвердить и закрыть жалобу'}
            </button>
          </footer>
        )}
      </div>
    </Phone>
  );
}
