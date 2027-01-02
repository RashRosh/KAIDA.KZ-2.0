'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import type { AdminRole } from '@/modules/admin/contracts/admin-rbac.contract';
import { adminRoleLabel, adminText } from '@/modules/admin/i18n/admin-i18n';
import { KaidaIcon } from './KaidaIcon';
import { toggleAdminTestMode } from './test-mode-client';
import styles from './TestModeBanner.module.css';

export function TestModeBanner({ role }: { role: AdminRole }) {
  const { locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function onExit() {
    setBusy(true);
    setFailed(false);
    try {
      const result = await toggleAdminTestMode(false);
      if (!result.ok) {
        setFailed(true);
        return;
      }
      window.location.reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={styles.banner}
      role="status"
      aria-live="polite"
      data-testid="test-mode-banner"
    >
      <div className={styles.inner}>
        <div className={styles.copy}>
          <span className={styles.badge}>
            <KaidaIcon name="alert" size={14} />
            <span>{adminText(locale, 'banner.title')}</span>
          </span>
          <span className={styles.roleChip} data-testid="test-mode-banner-role">
            {adminRoleLabel(locale, role)}
          </span>
          <p className={styles.subtitle}>{adminText(locale, 'banner.subtitle')}</p>
        </div>
        <div className={styles.actions}>
          {failed && <p className={styles.errorText} role="alert">{adminText(locale, 'banner.error')}</p>}
          <button
            type="button"
            className={styles.exitButton}
            onClick={() => void onExit()}
            disabled={busy}
            data-testid="test-mode-exit-button"
          >
            <KaidaIcon name="close" size={16} />
            <span>{busy ? adminText(locale, 'banner.exiting') : adminText(locale, 'banner.exit')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
