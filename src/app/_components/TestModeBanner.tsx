'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import type { AdminRole } from '@/modules/admin/contracts/admin-rbac.contract';
import { adminRoleLabel, adminText } from '@/modules/admin/i18n/admin-i18n';
import { KaidaIcon } from './KaidaIcon';
import { watchSessionChanges } from './session-change';
import { clearTestModeClientCaches, toggleAdminTestMode } from './test-mode-client';
import {
  markTestModeAuthorized,
  revalidateTestModeAccess,
  startForegroundTestModeRevalidation,
} from './test-mode-guard';
import styles from './TestModeBanner.module.css';

type BannerStatus = 'active' | 'revoked' | 'network_error';

export function TestModeBanner({ role }: { role: AdminRole }) {
  const { locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState<BannerStatus>('active');
  const exitingRef = useRef(false);

  useEffect(() => {
    markTestModeAuthorized();
    return startForegroundTestModeRevalidation({
      shouldSkip: () => exitingRef.current,
      watchSession: watchSessionChanges,
      onActive: () => {
        setStatus('active');
      },
      onRevoked: () => {
        clearTestModeClientCaches();
        setStatus('revoked');
        window.location.reload();
      },
      onNetworkFailure: () => {
        clearTestModeClientCaches();
        setStatus('network_error');
      },
    });
  }, []);

  async function onExit() {
    exitingRef.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const result = await toggleAdminTestMode(false);
      if (!result.ok) {
        exitingRef.current = false;
        setFailed(true);
        return;
      }
      setStatus('revoked');
      window.location.reload();
    } catch {
      exitingRef.current = false;
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function onRetryCheck() {
    setRetrying(true);
    try {
      const outcome = await revalidateTestModeAccess();
      if (outcome === 'active') {
        setStatus('active');
      } else if (outcome === 'revoked') {
        clearTestModeClientCaches();
        setStatus('revoked');
        window.location.reload();
      } else {
        setStatus('network_error');
      }
    } finally {
      setRetrying(false);
    }
  }

  if (status === 'revoked') {
    return (
      <div
        className={styles.failClosedCover}
        role="alertdialog"
        aria-modal="true"
        aria-live="assertive"
        data-testid="test-mode-revoked-cover"
      >
        <div className={styles.failClosedCard}>
          <div className={styles.failClosedHeader}>
            <KaidaIcon name="lock" size={20} />
            <h2 className={styles.failClosedTitle}>{adminText(locale, 'banner.revokedTitle')}</h2>
          </div>
          <p className={styles.failClosedBody}>{adminText(locale, 'banner.revokedBody')}</p>
        </div>
      </div>
    );
  }

  if (status === 'network_error') {
    return (
      <div
        className={styles.failClosedCover}
        role="alertdialog"
        aria-modal="true"
        aria-live="assertive"
        data-testid="test-mode-revalidation-blocked"
      >
        <div className={styles.failClosedCard}>
          <div className={styles.failClosedHeader}>
            <KaidaIcon name="alert" size={20} />
            <h2 className={styles.failClosedTitle}>{adminText(locale, 'banner.revalidationBlockedTitle')}</h2>
          </div>
          <p className={styles.failClosedBody}>{adminText(locale, 'banner.revalidationBlockedBody')}</p>
          {failed && <p className={styles.errorText} role="alert">{adminText(locale, 'banner.error')}</p>}
          <div className={styles.failClosedActions}>
            <button
              type="button"
              className={styles.retryButton}
              onClick={() => void onRetryCheck()}
              disabled={retrying || busy}
              data-testid="test-mode-retry-check"
            >
              <KaidaIcon name="refresh" size={16} />
              <span>{retrying ? adminText(locale, 'banner.checking') : adminText(locale, 'banner.retryCheck')}</span>
            </button>
            <button
              type="button"
              className={styles.exitButton}
              onClick={() => void onExit()}
              disabled={busy || retrying}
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
