'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '@/i18n/I18nProvider';
import { SearchIcon } from './SearchIcon';
import { buildCanonicalShareUrl, sharePublicLink } from './share-link';
import offerStyles from './offer.module.css';
import styles from './share-button.module.css';

function selectLink(input: HTMLInputElement) {
  input.select();
  input.scrollLeft = 0;
}

export function ShareButton({ path, title }: { path: string; title: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const pending = useRef(false);
  const titleId = useId();
  const hintId = useId();

  useEffect(() => () => {
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
  }, []);

  useEffect(() => {
    if (manualUrl) dialog.current?.showModal();
  }, [manualUrl]);

  async function handleShare() {
    if (pending.current) return;
    pending.current = true;
    const url = buildCanonicalShareUrl(window.location.origin, path);
    const result = await sharePublicLink({ title, url });
    pending.current = false;
    if (!button.current) return;

    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    setCopied(result === 'copied');
    if (result === 'copied') {
      copiedTimer.current = setTimeout(() => {
        copiedTimer.current = null;
        setCopied(false);
      }, 2500);
    }
    if (result === 'manual') setManualUrl(url);
  }

  return (
    <>
      <button
        ref={button}
        className={offerStyles.iconButton}
        type="button"
        aria-label={t('share.button')}
        data-testid="buyer-share-button"
        onClick={handleShare}
      >
        <SearchIcon name={copied ? 'check' : 'share'} />
      </button>
      {copied && createPortal(
        <div className={`${offerStyles.tokens} ${styles.toast}`} role="status" aria-live="polite" data-testid="share-copied-toast">
          {t('share.copied')}
        </div>,
        document.body,
      )}
      <dialog
        ref={dialog}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={hintId}
        data-testid="share-manual-dialog"
        onClose={() => {
          setManualUrl(null);
          button.current?.focus({ preventScroll: true });
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
              event.clientY < bounds.top || event.clientY > bounds.bottom) {
            event.currentTarget.close();
          }
        }}
      >
        <h2 id={titleId}>{t('share.manualTitle')}</h2>
        <p id={hintId}>{t('share.manualHint')}</p>
        <input
          type="text"
          readOnly
          value={manualUrl ?? ''}
          aria-label={t('share.linkLabel')}
          onFocus={(event) => selectLink(event.currentTarget)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            selectLink(event.currentTarget);
          }}
        />
        <button className={styles.close} type="button" onClick={() => dialog.current?.close()}>
          {t('share.close')}
        </button>
      </dialog>
    </>
  );
}
