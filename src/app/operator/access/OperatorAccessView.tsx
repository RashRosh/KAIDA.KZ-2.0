'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import { ADMIN_ACTION_HEADER, ADMIN_ACTION_HEADER_VALUE } from '@/modules/admin/config/admin-rbac.config';
import type { AdminMePayload, AdminRolesPayload } from '@/modules/admin/contracts/admin-rbac.contract';
import { adminAuditActionLabel, adminRoleLabel, adminText } from '@/modules/admin/i18n/admin-i18n';
import { KaidaIcon } from '@/app/_components/KaidaIcon';
import { toggleAdminTestMode } from '@/app/_components/test-mode-client';
import styles from './operator-access.module.css';

function formatDateTime(iso: string, locale: 'ru' | 'kk'): string {
  return new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-KZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function OperatorAccessView({ initialMe }: { initialMe: AdminMePayload }) {
  const { locale, setLocale } = useI18n();
  const [me, setMe] = useState<AdminMePayload>(initialMe);
  const [rolesData, setRolesData] = useState<AdminRolesPayload | null>(null);
  const [rolesState, setRolesState] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    initialMe.role === 'owner' ? 'loading' : 'idle',
  );
  const [reloadTick, setReloadTick] = useState(0);
  const [testModeBusy, setTestModeBusy] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [grantBusy, setGrantBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (me.role !== 'owner') return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/operator/roles', { cache: 'no-store' });
        if (!response.ok) throw new Error('roles');
        const data = (await response.json()) as AdminRolesPayload;
        if (!cancelled) {
          setRolesData(data);
          setRolesState('ready');
        }
      } catch {
        if (!cancelled) setRolesState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [me.role, reloadTick]);

  function reloadRoles() {
    setRolesState('loading');
    setReloadTick((value) => value + 1);
  }

  function mapErrorCode(code: string | undefined): string {
    switch (code) {
      case 'STEP_UP_REQUIRED':
        return adminText(locale, 'access.errorStepUp');
      case 'TARGET_USER_NOT_FOUND':
        return adminText(locale, 'access.errorNotFound');
      case 'TARGET_NOT_VERIFIED':
        return adminText(locale, 'access.errorNotVerified');
      case 'INVALID_PHONE':
        return adminText(locale, 'access.errorInvalidPhone');
      case 'CANNOT_MODIFY_OWNER':
        return adminText(locale, 'access.errorOwnerProtected');
      default:
        return adminText(locale, 'access.errorGeneric');
    }
  }

  async function onToggleTestMode(nextEnabled: boolean) {
    setTestModeBusy(true);
    setFeedback(null);
    try {
      const result = await toggleAdminTestMode(nextEnabled);
      if (!result.ok) {
        setFeedback({ kind: 'err', text: adminText(locale, 'access.errorGeneric') });
        return;
      }
      setMe((prev) => ({ ...prev, testModeActive: result.testModeActive }));
      setFeedback({
        kind: 'ok',
        text: adminText(locale, result.testModeActive ? 'access.testModeEnabledToast' : 'access.testModeDisabledToast'),
      });
      window.location.reload();
    } catch {
      setFeedback({ kind: 'err', text: adminText(locale, 'access.errorGeneric') });
    } finally {
      setTestModeBusy(false);
    }
  }

  async function onGrantSubmit(event: FormEvent) {
    event.preventDefault();
    setGrantBusy(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/operator/roles/grant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE,
        },
        body: JSON.stringify({ phone: phoneInput, reason: reasonInput }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
      if (!response.ok) {
        if (data?.error?.code === 'STEP_UP_REQUIRED') {
          setMe((prev) => ({ ...prev, stepUpFresh: false }));
        }
        setFeedback({ kind: 'err', text: mapErrorCode(data?.error?.code) });
        return;
      }
      setPhoneInput('');
      setReasonInput('');
      setFeedback({ kind: 'ok', text: adminText(locale, 'access.grantSuccess') });
      reloadRoles();
    } catch {
      setFeedback({ kind: 'err', text: adminText(locale, 'access.errorGeneric') });
    } finally {
      setGrantBusy(false);
    }
  }

  async function onRevoke(userId: string) {
    setRevokingId(userId);
    setFeedback(null);
    try {
      const response = await fetch('/api/operator/roles/revoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE,
        },
        body: JSON.stringify({ userId }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
      if (!response.ok) {
        if (data?.error?.code === 'STEP_UP_REQUIRED') {
          setMe((prev) => ({ ...prev, stepUpFresh: false }));
        }
        setFeedback({ kind: 'err', text: mapErrorCode(data?.error?.code) });
        return;
      }
      setFeedback({ kind: 'ok', text: adminText(locale, 'access.revokeSuccess') });
      reloadRoles();
    } catch {
      setFeedback({ kind: 'err', text: adminText(locale, 'access.errorGeneric') });
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className={styles.shell}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <Link href="/operator" className={styles.backLink} data-testid="access-back-operator">
              <KaidaIcon name="arrow-left" size={16} />
              <span>{adminText(locale, 'nav.backOperator')}</span>
            </Link>
            <h1 className={styles.title}>{adminText(locale, 'access.title')}</h1>
          </div>
          <div className={styles.langGroup} role="group" aria-label="Language">
            <button
              type="button"
              className={`${styles.langBtn}${locale === 'ru' ? ` ${styles.langBtnActive}` : ''}`}
              aria-pressed={locale === 'ru'}
              onClick={() => void setLocale('ru')}
              data-testid="access-lang-ru"
            >
              RU
            </button>
            <button
              type="button"
              className={`${styles.langBtn}${locale === 'kk' ? ` ${styles.langBtnActive}` : ''}`}
              aria-pressed={locale === 'kk'}
              onClick={() => void setLocale('kk')}
              data-testid="access-lang-kk"
            >
              KK
            </button>
          </div>
        </header>

        {feedback && (
          <div
            className={feedback.kind === 'ok' ? styles.alertSuccess : styles.alertError}
            role={feedback.kind === 'err' ? 'alert' : 'status'}
            data-testid="access-feedback"
          >
            {feedback.text}
          </div>
        )}

        <div className={styles.grid}>
          <section className={styles.card} data-testid="access-role-card">
            <h2 className={styles.cardTitle}>
              <KaidaIcon name="shield" size={18} />
              <span>{adminText(locale, 'access.yourRole')}</span>
            </h2>
            <div className={styles.metaRow}>
              <span
                className={me.role === 'owner' ? styles.roleBadgeOwner : styles.roleBadgeSuperuser}
                data-testid="access-current-role-badge"
              >
                {adminRoleLabel(locale, me.role)}
              </span>
              <span className={styles.smallText}>
                {adminText(locale, me.source === 'db' ? 'role.source.db' : 'role.source.legacy_env')}
              </span>
            </div>
            <p className={styles.bodyText}>
              {adminText(locale, 'access.phone')}: <strong>{me.maskedPhone}</strong>
            </p>
            {me.role === 'superuser' && (
              <p className={styles.bodyText} data-testid="access-superuser-readonly-note">
                {adminText(locale, 'access.superuserReadOnly')}
              </p>
            )}
            {me.role === 'owner' && (
              me.stepUpFresh ? (
                <div className={styles.statusOk} data-testid="access-stepup-fresh">
                  <KaidaIcon name="checkCircle" size={16} />
                  <span>{adminText(locale, 'access.stepUpFresh')}</span>
                </div>
              ) : (
                <div className={styles.actionsRow} data-testid="access-stepup-expired">
                  <div className={styles.statusWarn}>
                    <KaidaIcon name="lock" size={16} />
                    <span>{adminText(locale, 'access.stepUpExpired')}</span>
                  </div>
                  <Link href="/login?next=/operator/access" className={styles.secondaryBtn} data-testid="access-relogin-link">
                    {adminText(locale, 'access.relogin')}
                  </Link>
                </div>
              )
            )}
          </section>

          <section className={styles.card} data-testid="access-test-mode-card">
            <h2 className={styles.cardTitle}>
              <KaidaIcon name={me.testModeActive ? 'eye' : 'eyeOff'} size={18} />
              <span>{adminText(locale, 'access.testModeTitle')}</span>
            </h2>
            <p className={styles.bodyText}>{adminText(locale, 'access.testModeHint')}</p>
            <div className={styles.metaRow}>
              <span className={me.testModeActive ? styles.statusActive : styles.statusRevoked} data-testid="access-test-mode-status">
                {adminText(locale, me.testModeActive ? 'access.testModeOn' : 'access.testModeOff')}
              </span>
            </div>
            <div className={styles.actionsRow}>
              <button
                type="button"
                className={me.testModeActive ? styles.dangerBtn : styles.primaryBtn}
                disabled={testModeBusy}
                onClick={() => void onToggleTestMode(!me.testModeActive)}
                data-testid="access-test-mode-toggle"
              >
                {adminText(locale, me.testModeActive ? 'access.disableTestMode' : 'access.enableTestMode')}
              </button>
              {me.testModeActive && (
                <Link href="/" className={styles.secondaryBtn} data-testid="access-open-search-link">
                  {adminText(locale, 'access.openSearch')}
                </Link>
              )}
            </div>
          </section>
        </div>

        {me.role === 'owner' && (
          <>
            <section className={styles.card} data-testid="access-grant-section">
              <h2 className={styles.cardTitle}>
                <KaidaIcon name="user" size={18} />
                <span>{adminText(locale, 'access.grantTitle')}</span>
              </h2>
              <p className={styles.bodyText}>{adminText(locale, 'access.grantHint')}</p>
              <form className={styles.form} onSubmit={(e) => void onGrantSubmit(e)}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="grant-phone">{adminText(locale, 'access.phoneLabel')}</label>
                  <input
                    id="grant-phone"
                    type="tel"
                    className={styles.input}
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder={adminText(locale, 'access.phonePlaceholder')}
                    required
                    data-testid="grant-superuser-phone"
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="grant-reason">{adminText(locale, 'access.reasonLabel')}</label>
                  <input
                    id="grant-reason"
                    type="text"
                    maxLength={240}
                    className={styles.input}
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                    placeholder={adminText(locale, 'access.reasonPlaceholder')}
                    data-testid="grant-superuser-reason"
                  />
                </div>
                <div className={styles.actionsRow}>
                  <button
                    type="submit"
                    className={styles.primaryBtn}
                    disabled={grantBusy || !phoneInput.trim()}
                    data-testid="grant-superuser-submit"
                  >
                    {adminText(locale, grantBusy ? 'access.granting' : 'access.grantButton')}
                  </button>
                </div>
              </form>
            </section>

            <section className={styles.card} data-testid="access-roles-list-section">
              <h2 className={styles.cardTitle}>
                <KaidaIcon name="shield" size={18} />
                <span>{adminText(locale, 'access.rolesTitle')}</span>
              </h2>
              {rolesState === 'error' && (
                <div className={styles.actionsRow}>
                  <p className={styles.alertError}>{adminText(locale, 'access.loadError')}</p>
                  <button type="button" className={styles.secondaryBtn} onClick={reloadRoles}>
                    {adminText(locale, 'access.retry')}
                  </button>
                </div>
              )}
              {rolesState === 'ready' && rolesData && rolesData.roles.length === 0 && (
                <p className={styles.bodyText}>{adminText(locale, 'access.rolesEmpty')}</p>
              )}
              {rolesState === 'ready' && rolesData && rolesData.roles.length > 0 && (
                <ul className={styles.list}>
                  {rolesData.roles.map((entry) => (
                    <li key={entry.userId} className={styles.listItem} data-testid={`role-row-${entry.userId}`}>
                      <div className={styles.itemMeta}>
                        <div className={styles.metaRow}>
                          <span className={styles.phoneText}>{entry.maskedPhone}</span>
                          <span className={entry.role === 'owner' ? styles.roleBadgeOwner : styles.roleBadgeSuperuser}>
                            {adminRoleLabel(locale, entry.role)}
                          </span>
                          <span className={entry.active ? styles.statusActive : styles.statusRevoked}>
                            {adminText(locale, entry.active ? 'access.statusActive' : 'access.statusRevoked')}
                          </span>
                        </div>
                        <p className={styles.smallText}>
                          {formatDateTime(entry.grantedAt, locale)}
                          {entry.revokedAt ? ` · ${adminText(locale, 'access.statusRevoked')}: ${formatDateTime(entry.revokedAt, locale)}` : ''}
                        </p>
                      </div>
                      {entry.role === 'owner' ? (
                        <span className={styles.smallText}>{adminText(locale, 'access.ownerImmutable')}</span>
                      ) : entry.active ? (
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          disabled={revokingId === entry.userId}
                          onClick={() => void onRevoke(entry.userId)}
                          data-testid={`revoke-superuser-${entry.userId}`}
                        >
                          {adminText(locale, revokingId === entry.userId ? 'access.revoking' : 'access.revokeButton')}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={styles.card} data-testid="access-audit-section">
              <h2 className={styles.cardTitle}>
                <KaidaIcon name="clock" size={18} />
                <span>{adminText(locale, 'access.auditTitle')}</span>
              </h2>
              {rolesState === 'ready' && rolesData && rolesData.audit.length === 0 && (
                <p className={styles.bodyText}>{adminText(locale, 'access.auditEmpty')}</p>
              )}
              {rolesState === 'ready' && rolesData && rolesData.audit.length > 0 && (
                <ul className={styles.list}>
                  {rolesData.audit.map((item) => (
                    <li key={item.id} className={styles.listItem} data-testid={`audit-row-${item.action}`}>
                      <div className={styles.itemMeta}>
                        <span className={styles.phoneText}>{adminAuditActionLabel(locale, item.action)}</span>
                        <p className={styles.smallText}>
                          {formatDateTime(item.createdAt, locale)}
                          {item.actorMaskedPhone ? ` · actor: ${item.actorMaskedPhone}` : ''}
                          {item.targetMaskedPhone ? ` · target: ${item.targetMaskedPhone}` : ''}
                          {item.reason ? ` · ${item.reason}` : ''}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
