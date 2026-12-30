'use client';

import { useState } from 'react';
import { OfferDetails } from '../../(buyer)/_ui/offer-details';
import { PriceLine } from '../../(buyer)/_ui/buyer-ui';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import type { CardPreviewPage } from '../../../modules/seller-input/application/card-preview';
import { Bar, Phone } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import styles from './CardPreviewScreen.module.css';

// pre-publication-buyer-preview (contract rev 1) as revised by seller-ai-text-real-parser §20 (PO 2026-10-21): the
// Seller's PRIVATE preview of a card that is not published, a screen of the editor (the form stays mounted, nothing typed
// is lost). «Предпросмотр карточки» with a compact status, then the buyer's own presentation (`OfferDetails`, contacts and
// route inert, the week behind a disclosure). Actions: «Редактировать» and «Перейти к публикации» — the editor's existing
// «Проверить и опубликовать» into the explicit confirmation; with required fields missing, «Дополнить карточку» and
// what is missing. Nothing is published or saved from here.

export type PreviewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; pages: CardPreviewPage[]; change: boolean; problems: MessageKey[] };

export function CardPreviewScreen({ state, onClose, onRetry, onPublish, onComplete }: {
  state: PreviewState;
  onClose: () => void;
  onRetry: () => void;
  onPublish: () => void;
  onComplete: () => void;
}) {
  const { t } = useSellerI18n();
  const [index, setIndex] = useState<number | null>(null);
  const title = t('preview.cardTitle');
  if (state.status !== 'ready') {
    return (
      <Phone>
        <Bar title={title} onBack={onClose} backLabel={t('preview.backEdit')} />
        <main className={`body ${frame.list}`} aria-busy={state.status === 'loading' || undefined}>
          {state.status === 'loading'
            ? <div className="sk" style={{ height: 160, borderRadius: 10 }} aria-hidden="true" />
            : (
              <div className={`${frame.notice} ${frame.noticeErr} ${frame.task}`} role="alert">
                <div>
                  <SellerIcon name="alert" size={20} />
                  <p>{t('preview.loadError')}</p>
                </div>
                <button type="button" className="btn btn-o sm" style={{ alignSelf: 'flex-start', minHeight: 44, height: 'auto' }} onClick={onRetry}>
                  <SellerIcon name="refresh" size={18} />{t('cabinet.retry')}
                </button>
              </div>
            )}
        </main>
      </Phone>
    );
  }
  const { pages, change, problems } = state;
  const current = pages.length === 1 ? 0 : index;
  const status = (
    <p role="note" className={frame.previewStatus} data-testid="preview-status">
      <SellerIcon name="eyeOff" size={18} /><span>{change ? t('preview.statusChange') : t('preview.statusDraft')}</span>
    </p>
  );
  const foot = (
    <div className="foot" data-testid="preview-actions">
      <p className={frame.cap}>{t('preview.inertNote')}</p>
      {problems.length > 0 ? (
        <>
          <p className={frame.cap} role="status" data-testid="preview-problems" style={{ color: 'var(--ink)' }}>{t('preview.problems', { fields: problems.map((key) => t(key)).join(', ') })}</p>
          <button type="button" className="btn btn-p lg w" onClick={onComplete}>{t('preview.complete')}</button>
        </>
      ) : (
        <>
          <button type="button" className="btn btn-p lg w" onClick={onPublish} data-testid="preview-publish">{t('preview.toPublish')}</button>
          <button type="button" className="btn btn-g w" onClick={onClose}>{t('preview.edit')}</button>
        </>
      )}
    </div>
  );
  if (current === null) {
    return (
      <Phone>
        <Bar title={title} onBack={onClose} backLabel={t('preview.backEdit')} />
        {status}
        <main className={`body ${frame.list}`}>
          <h2 className={frame.sourceSectionLabel} style={{ margin: 0 }}>{t('cardScreen.inPoints', { count: pages.length })}</h2>
          <p className={frame.cap}>{t('preview.choosePoint')}</p>
          {pages.map((page, position) => (
            <button key={page.offer.id} type="button" className={frame.editorCard} style={{ position: 'relative', paddingRight: 36 }} onClick={() => setIndex(position)} data-testid="preview-point">
              <div className={frame.pointPin} aria-hidden="true"><SellerIcon name="pin" size={20} /></div>
              <div className={frame.sourceBody}>
                <div className={frame.sourceTitle}>{page.offer.location.name}</div>
                <div className={frame.cap}><PriceLine offer={page.offer} /></div>
              </div>
              <span className={frame.chev} style={{ right: 12 }} aria-hidden="true"><SellerIcon name="right" /></span>
            </button>
          ))}
        </main>
        {foot}
      </Phone>
    );
  }
  const page = pages[current]!;
  const noPhoto = page.offer.photos.length === 0;
  return (
    <Phone>
      <Bar
        title={title}
        onBack={pages.length === 1 ? onClose : () => setIndex(null)}
        backLabel={pages.length === 1 ? t('preview.backEdit') : t('preview.backList')}
      />
      {status}
      <main className={`body np${noPhoto ? ` ${styles.compactNoPhoto}` : ''}`} style={{ gap: 0 }} data-testid="card-preview">
        <OfferDetails offer={page.offer} inert scheduleLabel={t('preview.showSchedule')} />
      </main>
      {foot}
    </Phone>
  );
}
