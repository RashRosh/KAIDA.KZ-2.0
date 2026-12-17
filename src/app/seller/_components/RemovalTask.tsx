'use client';

import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import type { SellerCard } from './card-model';
import css from './removal-task.module.css';

// seller-removal-notify: the top task on «Моя витрина» while the operator has removed cards. One card opens its
// removed-card screen at once; several turn on the «Снятые · N» filter. Nothing is shown without removed cards.
export function RemovalTask({ removed, onOpenCard, onShowRemoved }: {
  removed: SellerCard[];
  onOpenCard: (cardId: string) => void;
  onShowRemoved: () => void;
}) {
  const { t } = useSellerI18n();
  if (removed.length === 0) return null;
  const only = removed.length === 1 ? removed[0]! : null;
  const title = only ? `${only.lead.product.name}${only.lead.packLabel ? ` · ${only.lead.packLabel}` : ''}` : null;
  return (
    <section className={`${frame.notice} ${frame.noticeErr} ${frame.task} ${css.root}`} aria-labelledby="removal-task-title" data-testid="removal-task">
      <div>
        <SellerIcon name="eyeOff" className={css.icon} />
        <div className={frame.taskText}>
          <b id="removal-task-title" data-testid="removal-task-title">{t('removal.taskTitle', { count: removed.length })}</b>
          {title && <p className={css.cardTitle}>{title}</p>}
          <p className={css.line}>{t(only ? 'removal.taskOne' : 'removal.taskMany')}</p>
        </div>
      </div>
      <button type="button" className="btn btn-o w" data-testid="removal-task-open"
        onClick={() => (only ? onOpenCard(only.cardId) : onShowRemoved())}>
        {only ? t('removal.taskOpenOne') : `${t('removal.taskOpenMany')} · ${removed.length}`}
        <SellerIcon name="right" size={18} />
      </button>
    </section>
  );
}
