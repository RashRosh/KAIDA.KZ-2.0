'use client';

import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import sellerFrame from '../seller/_kaida/seller-screen.module.css';
import { KaidaIcon } from './KaidaIcon';
import {
  getPwaInstallMode,
  getPwaInstallServerSnapshot,
  subscribePwaInstall,
  triggerPwaInstallPrompt,
} from './pwa-install';
import styles from './pwa-install-row.module.css';

export function PwaInstallRow({ variant, grouped = false }: { variant: 'buyer' | 'seller'; grouped?: boolean }) {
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
      className={variant === 'seller' || grouped ? `${styles.iosPanel} ${styles.iosPanelGrouped}` : styles.iosPanel}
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
        <KaidaIcon name="close" size={20} />
      </button>
    </div>
  );

  if (variant === 'seller') {
    const row = (
      <>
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
            <KaidaIcon name="download" size={20} />
          </span>
          <div className={sellerFrame.sourceBody}>
            <div className={`ts ${sellerFrame.sourceTitle} ${styles.label}`}>{t('pwa.install')}</div>
          </div>
          <span className={styles.chevron} aria-hidden="true">
            <KaidaIcon name={showIosPanel ? 'down' : 'right'} size={20} />
          </span>
        </button>
        {iosPanel}
      </>
    );

    if (grouped) return row;

    return <div className={`card ${sellerFrame.detailActions}`}>{row}</div>;
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`li ${grouped ? styles.buyerRowGrouped : styles.buyerRow}`}
        data-testid="pwa-install-row"
        disabled={busy}
        aria-busy={busy || undefined}
        aria-expanded={isIos ? showIosPanel : undefined}
        aria-controls={isIos ? panelId : undefined}
        onClick={() => void onActivate()}
      >
        <span className={styles.rowIcon} aria-hidden="true">
          <KaidaIcon name="download" size={20} />
        </span>
        <div className="mid">
          <div className={`ts ${styles.label}`}>{t('pwa.install')}</div>
        </div>
        <span className={styles.chevron} aria-hidden="true">
          <KaidaIcon name={showIosPanel ? 'down' : 'right'} size={20} />
        </span>
      </button>
      {iosPanel}
    </>
  );
}
