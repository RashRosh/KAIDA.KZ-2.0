'use client';

import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { Sheet } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import { photosFor, photoUrlsFor } from './photo-memory';
import { safeBlobUrl } from './photo-prepare';
import styles from './photo-input.module.css';

// seller-photo-input §3.1 item 6 on «Черновики из текста»: where the list came from photos — the source caption,
// the PO reminder and, while this tab still holds the photos in memory, «Посмотреть фото» to compare the numbers.
// The viewer is a sheet: several full photos need a layer over the review, which stays as it was underneath. It is
// rendered into the phone shell like every seller sheet, not inside the scrolling review.
export function PhotoReviewSource({ inputId }: { inputId: string }) {
  const { t } = useSellerI18n();
  const [count] = useState(() => photosFor(inputId)?.length ?? 0);
  const [viewer, setViewer] = useState<{ urls: string[]; host: Element } | null>(null);
  const section = useRef<HTMLElement>(null);

  function open() {
    const host = section.current?.closest('.ph') ?? document.body;
    setViewer({ urls: photoUrlsFor(inputId), host });
  }

  return (
    <section ref={section} className={styles.photoSource} data-testid="photo-review-source" aria-label={t('photo.reviewSource')}>
      <p className={styles.photoSourceTitle}><SellerIcon name="camera" size={16} />{t('photo.reviewSource')}</p>
      <p className={styles.photoReminder} role="note" data-testid="photo-review-reminder">{t('photo.reviewReminder')}</p>
      {count > 0 && (
        <button type="button" className={`btn btn-o ${styles.view}`} onClick={open} data-testid="photo-review-view">
          <SellerIcon name="image" size={20} />{count > 1 ? t('photo.viewCount', { count }) : t('photo.view')}
        </button>
      )}
      {viewer && createPortal((
        <Sheet title={t('photo.viewerTitle')} closeLabel={t('photo.close')} onClose={() => setViewer(null)}>
          <p className={styles.viewerNote}>{t('photo.viewerNote')}</p>
          <ul className={styles.viewerList} data-testid="photo-viewer" tabIndex={0} aria-label={t('photo.viewerTitle')}>
            {viewer.urls.map((url, index) => (
              <li key={url}>
                {/* A local object URL of the seller's own photo: next/image cannot optimise it. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={safeBlobUrl(url)} alt={t('photo.previewAlt', { index: index + 1, count: viewer.urls.length })} />
              </li>
            ))}
          </ul>
          <button type="button" className={`btn btn-o w ${styles.viewerClose}`} onClick={() => setViewer(null)} data-testid="photo-viewer-close">
            {t('photo.close')}
          </button>
        </Sheet>
      ), viewer.host)}
    </section>
  );
}
