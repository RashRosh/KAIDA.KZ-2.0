'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type {
  SellerFeedbackPointSummary,
  SellerFeedbackSummary,
} from '../../../modules/seller-feedback/contracts/seller-feedback-summary.contract';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';

type SummaryState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'unauthorized' }
  | { kind: 'error' }
  | { kind: 'ready'; summary: SellerFeedbackSummary };

function formatUpdatedTime(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function contactChannelsLine(
  point: SellerFeedbackPointSummary,
  t: ReturnType<typeof useSellerI18n>['t'],
): string | null {
  if (point.contacts.total <= 0) return null;
  const parts: string[] = [];
  if (point.contacts.phone > 0) parts.push(t('feedback.channel.phone', { count: point.contacts.phone }));
  if (point.contacts.whatsapp > 0) parts.push(t('feedback.channel.whatsapp', { count: point.contacts.whatsapp }));
  if (point.contacts.telegram > 0) parts.push(t('feedback.channel.telegram', { count: point.contacts.telegram }));
  return parts.length > 0 ? parts.join(' · ') : null;
}

// P2-18 (docs/slices/seller-feedback-summary): compact 7-day buyer interest summary per trading point on S01.
// Loads independently of showcase cards so a summary failure never blocks card management.
export function SellerFeedbackSummaryBlock({ enabled }: { enabled: boolean }) {
  const { locale, t } = useSellerI18n();
  const [state, setState] = useState<SummaryState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch('/api/seller/feedback-summary', { cache: 'no-store' });
        if (!alive) return;
        if (res.status === 401) {
          setState({ kind: 'unauthorized' });
          return;
        }
        if (!res.ok) throw new Error('summary');
        const body = (await res.json()) as { summary?: SellerFeedbackSummary };
        if (!body?.summary || !Array.isArray(body.summary.points)) throw new Error('summary');
        if (alive) setState({ kind: 'ready', summary: body.summary });
      } catch {
        if (alive) setState((current) => (current.kind === 'ready' ? current : { kind: 'error' }));
      }
    })();
    return () => { alive = false; };
  }, [enabled, attempt]);

  const retry = useCallback(() => {
    setState({ kind: 'loading' });
    setAttempt((v) => v + 1);
  }, []);

  if (!enabled || state.kind === 'idle' || state.kind === 'unauthorized') return null;

  if (state.kind === 'loading') {
    return (
      <section className={frame.feedbackCard} aria-busy="true" aria-label={t('feedback.title')} data-testid="seller-feedback-summary">
        <div className={frame.feedbackSkel}>
          <div className={frame.feedbackSkelBar} />
        </div>
      </section>
    );
  }

  if (state.kind === 'error') {
    return (
      <section className={`${frame.notice} ${frame.noticeErr} ${frame.task}`} role="alert" data-testid="seller-feedback-summary">
        <div>
          <SellerIcon name="alert" size={20} />
          <div className={frame.taskText}>
            <b>{t('feedback.title')}</b>
            <p>{t('feedback.loadError')}</p>
          </div>
        </div>
        <div className={frame.acts}>
          <button type="button" className="btn btn-o" onClick={retry}>{t('feedback.retry')}</button>
        </div>
      </section>
    );
  }

  const { summary } = state;
  if (summary.points.length === 0) return null;

  const activePoint = summary.points.find((p) => p.locationId === selectedId) ?? summary.points[0]!;
  const updatedTime = formatUpdatedTime(summary.generatedAt, locale);
  const channels = contactChannelsLine(activePoint, t);
  const allZero =
    activePoint.routes === 0 &&
    activePoint.contacts.total === 0 &&
    activePoint.matched === 0 &&
    activePoint.problems === 0;

  const allPointsZero = summary.points.every(
    (point) => point.routes === 0 && point.contacts.total === 0 && point.matched === 0 && point.problems === 0,
  );

  const detailsBody = (
    <>
      <div className={frame.feedbackPointRow}>
        {summary.points.length > 1 ? (
          <div className={frame.feedbackSelectWrap}>
            <select
              className={frame.feedbackSelect}
              aria-label={t('feedback.pointsLabel')}
              value={activePoint.locationId}
              onChange={(event) => setSelectedId(event.target.value)}
              data-testid="feedback-point-select"
            >
              {summary.points.map((point) => (
                <option key={point.locationId} value={point.locationId}>
                  {point.locationName}
                </option>
              ))}
            </select>
            <SellerIcon name="down" size={16} />
          </div>
        ) : (
          <p className={frame.feedbackPointName}>{activePoint.locationName}</p>
        )}
        <Link href={`/seller/points/${activePoint.locationId}/products?from=showcase`} className={frame.feedbackLink}>
          {t('feedback.pointProducts')}
          <SellerIcon name="right" size={16} />
        </Link>
      </div>

      {!summary.trackingActive ? (
        <p className={frame.feedbackNote} data-testid="feedback-tracking-inactive">{t('feedback.inactive')}</p>
      ) : (
        <>
          <ul className={frame.feedbackGrid}>
            <li className={frame.feedbackTile} data-testid="feedback-metric-routes">
              <span className={frame.feedbackNum}>{activePoint.routes}</span>
              <span className={frame.feedbackLabel}>{t('feedback.metric.routes')}</span>
            </li>
            <li className={frame.feedbackTile} data-testid="feedback-metric-contacts">
              <span className={frame.feedbackNum}>{activePoint.contacts.total}</span>
              <span className={frame.feedbackLabel}>{t('feedback.metric.contacts')}</span>
              {channels && <span className={frame.feedbackChannels}>{channels}</span>}
            </li>
            <li className={frame.feedbackTile} data-testid="feedback-metric-matched">
              <span className={frame.feedbackNum}>{activePoint.matched}</span>
              <span className={frame.feedbackLabel}>{t('feedback.metric.matched')}</span>
            </li>
            <li className={frame.feedbackTile} data-testid="feedback-metric-problems">
              <span className={frame.feedbackNum}>{activePoint.problems}</span>
              <span className={frame.feedbackLabel}>{t('feedback.metric.problems')}</span>
            </li>
          </ul>
          {allZero && (
            <p className={frame.feedbackNote} data-testid="feedback-empty-point">{t('feedback.emptyPoint')}</p>
          )}
        </>
      )}

      <p className={frame.feedbackFoot}>{t('feedback.footnote')}</p>
    </>
  );

  // UI-14-01: collapse all-zero stats into a single compact disclosure row so products stay above the fold.
  if (allPointsZero) {
    return (
      <section className={frame.feedbackCard} aria-label={t('feedback.title')} data-testid="seller-feedback-summary">
        <details data-testid="feedback-zero-disclosure">
          <summary
            data-testid="feedback-zero-summary"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              minHeight: 44,
              cursor: 'pointer',
              listStyle: 'none',
            }}
          >
            <span className={frame.feedbackPointName} style={{ fontWeight: 500 }}>{t('feedback.zeroCollapsed')}</span>
            <span className={frame.feedbackLink} style={{ flex: 'none' }}>
              {t('feedback.showDetails')}
              <SellerIcon name="down" size={16} />
            </span>
          </summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 10 }}>
            {updatedTime && <p className={frame.feedbackMeta}>{t('feedback.updatedAt', { time: updatedTime })}</p>}
            {detailsBody}
          </div>
        </details>
      </section>
    );
  }

  return (
    <section className={frame.feedbackCard} aria-label={t('feedback.title')} data-testid="seller-feedback-summary">
      <div className={frame.feedbackHead}>
        <h2 className={frame.feedbackTitle}>{t('feedback.title')}</h2>
        {updatedTime && <p className={frame.feedbackMeta}>{t('feedback.updatedAt', { time: updatedTime })}</p>}
      </div>
      {detailsBody}
    </section>
  );
}
