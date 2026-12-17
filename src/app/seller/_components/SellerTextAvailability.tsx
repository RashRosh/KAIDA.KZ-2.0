'use client';

import Link from 'next/link';
import type {
  AvailabilityCandidate,
  AvailabilityStatementView,
} from '../../../modules/seller-input/contracts/availability.contract';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import { formatAmount } from '../../_components/format-amount';
import { Check, Ic } from '../_kaida/ui';
import frame from '../_kaida/seller-screen.module.css';
import styles from './text-input.module.css';

const STATUS: Record<AvailabilityCandidate['status'], { className: string; key: MessageKey }> = {
  live: { className: styles.statusLive, key: 'showcase.statusLive' },
  pending: { className: styles.statusWarn, key: 'availability.statusPending' },
  off_here: { className: styles.statusOff, key: 'availability.statusOffHere' },
  off_before: { className: styles.statusOff, key: 'availability.statusOffBefore' },
};

// text-availability §4.1 item 3: one clear match — the only card found, and on sale — is pre-ticked; several matches
// (even when the others are already switched off), an uncertain pack or a changed statement wait for the Seller.
export function defaultAvailabilityTicks(view: AvailabilityStatementView) {
  const candidate = view.candidates[0];
  return view.candidates.length === 1 && candidate?.selectable && view.variant.state !== 'uncertain'
    ? [candidate.offerId] : [];
}

export function availabilitySummary(views: AvailabilityStatementView[]) {
  return {
    off: views.flatMap((view) => view.candidates).filter((candidate) => candidate.status === 'off_here').length,
    pending: views.flatMap((view) => view.candidates).filter((candidate) => candidate.status === 'pending').length,
    open: views.filter((view) => view.candidates.some((candidate) => candidate.selectable)).length,
  };
}

// text-availability §4.1 item 4: the «Нет в наличии» section of a text review and its single switch-off action.
export function SellerTextAvailability({ locationId, availability: views, pendingChangeSetIds, confirmHref, publishing, changed, ticks, onToggle }: {
  locationId: string | null;
  availability: AvailabilityStatementView[];
  pendingChangeSetIds: string[];
  confirmHref: (id: string) => string;
  publishing: boolean;
  changed: ReadonlySet<number>;
  ticks: ReadonlyMap<number, string[]>;
  onToggle: (index: number, offerId: string, on: boolean) => void;
}) {
  const { t } = useSellerI18n();

  const warn = (text: string) => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--warning)' }} role="status">
      <Ic name="alert" className="xs" /><p className="c" style={{ flex: 1, color: 'var(--warning)' }}>{text}</p>
    </div>
  );

  return (
    <>
      {pendingChangeSetIds.length > 0 && (
        <div className={`banner warn ${frame.notice} ${frame.noticeWarn}`} role="status" data-testid="availability-pending">
          <p className="c" style={{ color: 'var(--ink)' }}><b>{t('availability.pending', { count: pendingChangeSetIds.length })}</b></p>
          <Link className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href={confirmHref(pendingChangeSetIds[0]!)}>{t('availability.openConfirm')}</Link>
        </div>
      )}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="availability-block">
        <div className={frame.sourceSectionLabel}>{t('availability.title', { count: views.length })}</div>
        <div className={styles.listCard}>
          {views.map((view) => {
            const selectable = view.candidates.filter((candidate) => candidate.selectable);
            const notes = changed.has(view.index)
              ? warn(t('availability.changed'))
              : view.variant.state === 'uncertain'
                ? warn(view.variant.words ? t('availability.uncertain', { words: view.variant.words }) : t('availability.uncertainGeneric'))
                : view.candidates.length === 0
                  ? <p className="c c2">{t(view.others.length > 0 ? 'availability.packNotFound' : 'availability.notFound')}</p>
                  : selectable.length > 1 ? <p className="c c2">{t('availability.choose')}</p> : null;
            return (
              <article key={view.index} className={styles.listRow} data-testid={`availability-${view.index}`}>
                <div className={`ts ${frame.sourceTitle}`}>«{view.sourceQuote ?? view.label}»</div>
                {notes}
                {view.candidates.map((candidate) => {
                  const status = STATUS[candidate.status];
                  const name = candidate.packLabel ? `${candidate.title} · ${candidate.packLabel}` : candidate.title;
                  const checked = ticks.get(view.index)?.includes(candidate.offerId) ?? false;
                  return (
                    <div key={candidate.offerId} className={frame.textCandidateRow} data-testid={`availability-row-${candidate.offerId}`}>
                      {candidate.selectable
                        ? <div className={styles.availabilityCheck}><Check checked={checked} onChange={(on) => onToggle(view.index, candidate.offerId, on)} label={name} disabled={publishing} /></div>
                        : <span style={{ width: 24, flex: 'none' }} />}
                      <div className={frame.sourceBody} style={{ gap: 2 }}>
                        <div className={`ts ${frame.sourceTitle}`}>{name}</div>
                        {candidate.blocked && <p className="c" role="status">{t(candidate.blocked.kind === 'contradiction' ? 'switchOn.contradiction' : 'switchOn.blocked')}</p>}
                        {candidate.blocked?.kind === 'pending' && <Link className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href={confirmHref(candidate.blocked.changeSetId)}>{t('availability.openConfirm')}</Link>}
                        {candidate.price && <p className={`${frame.cap} num`}>{formatAmount(candidate.price.amount)} ₸{candidate.price.unit ? ` / ${candidate.price.unit}` : ''}</p>}
                        <p className={status.className}>{t(status.key)}</p>
                      </div>
                    </div>
                  );
                })}
                {view.others.map((other) => (
                  <div key={other.offerId} style={{ display: 'flex', gap: 8, alignItems: 'center', paddingLeft: 36 }}>
                    <Ic name="info" className="xs c2" />
                    <p className="c c2" style={{ flex: 1 }}>{t('availability.otherPack', { title: other.packLabel ? `${other.title} · ${other.packLabel}` : other.title })}</p>
                  </div>
                ))}
                {view.candidates.length === 0 && locationId && (
                  <Link className={`btn btn-g ${frame.inlineActionBtn}`} href={`/seller/points/${locationId}/products`}>{t('pointProducts.titleShort')}</Link>
                )}
              </article>
            );
          })}
        </div>
      </section>
      {views.some((view) => view.candidates.length > 0) && <p className="c c2">{t('availability.rule')}</p>}
    </>
  );
}
