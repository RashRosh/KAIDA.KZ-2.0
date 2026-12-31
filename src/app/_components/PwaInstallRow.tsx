'use client';

import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import sellerFrame from '../seller/_kaida/seller-screen.module.css';
import {
  getPwaInstallMode,
  getPwaInstallServerSnapshot,
  subscribePwaInstall,
  triggerPwaInstallPrompt,
} from './pwa-install';
import styles from './pwa-install-row.module.css';

function InstallIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3v12" />
      <path d="M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {expanded ? <path d="M6 9l6 6 6-6" /> : <path d="M9 6l6 6-6 6" />}
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function PwaInstallRow({ variant }: { variant: 'buyer' | 'seller' }) {
  const { t } = useI18n();
  const mode = useSyncExternalStore(
    subscribePwaInstall,
    getPwaInstallMode,
    getPwaInstallServerSnapshot,
  );
  const [busy, setBusy] = useState(false);
  const [iosOpen, setIosOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  if (mode === 'hidden') return null;

  const isIos = mode === 'ios-instructions';
  const showIosPanel = isIos && iosOpen;

  async function onActivate() {
    if (isIos) {
      setIosOpen((open) => !open);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await triggerPwaInstallPrompt();
    } finally {
      setBusy(false);
    }
  }

  function closeIosPanel() {
    setIosOpen(false);
    triggerRef.current?.focus();
  }

  const iosPanel = showIosPanel && (
    <div
      id={panelId}
      role="region"
      aria-label={t('pwa.install')}
      data-testid="pwa-ios-instructions"
      className={variant === 'seller' ? `${styles.iosPanel} ${styles.iosPanelSeller}` : styles.iosPanel}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeIosPanel();
        }
      }}
    >
      <p className={styles.iosText}>{t('pwa.iosInstructions')}</p>
      <button
        type="button"
        className={styles.iosClose}
        aria-label={t('pwa.close')}
        data-testid="pwa-ios-close"
        onClick={closeIosPanel}
      >
        <CloseIcon />
      </button>
    </div>
  );

  if (variant === 'seller') {
    return (
      <div className={`card ${sellerFrame.detailActions}`}>
        <button
          ref={triggerRef}
          type="button"
          className={`li ${sellerFrame.detailActionRow}`}
          data-testid="pwa-install-row"
          disabled={busy}
          aria-busy={busy || undefined}
          aria-expanded={isIos ? showIosPanel : undefined}
          aria-controls={isIos ? panelId : undefined}
          onClick={() => void onActivate()}
        >
          <span className={styles.sellerIcon} aria-hidden="true">
            <InstallIcon size={20} />
          </span>
          <div className={sellerFrame.sourceBody}>
            <div className={`ts ${sellerFrame.sourceTitle} ${styles.label}`}>{t('pwa.install')}</div>
          </div>
          <span className={styles.chevron} aria-hidden="true">
            <ChevronIcon expanded={showIosPanel} />
          </span>
        </button>
        {iosPanel}
      </div>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`li ${styles.buyerRow}`}
        data-testid="pwa-install-row"
        disabled={busy}
        aria-busy={busy || undefined}
        aria-expanded={isIos ? showIosPanel : undefined}
        aria-controls={isIos ? panelId : undefined}
        onClick={() => void onActivate()}
      >
        <span className={styles.rowIcon} aria-hidden="true">
          <InstallIcon size={22} />
        </span>
        <div className="mid">
          <div className={`ts ${styles.label}`}>{t('pwa.install')}</div>
        </div>
        <span className={styles.chevron} aria-hidden="true">
          <ChevronIcon expanded={showIosPanel} />
        </span>
      </button>
      {iosPanel}
    </>
  );
}
