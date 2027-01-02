'use client';

import Link from 'next/link';
import { announceSessionChange } from '../../_components/session-change';
import { clearTestModeClientCaches } from '../../_components/test-mode-cache';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import type { SupportTelegram } from '@/modules/legal/support-telegram';
import type { SupportWhatsapp } from '@/modules/legal/support-whatsapp';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { Bar, LoginRequired, Phone, Sheet } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import { InlineLanguage } from '../_kaida/InlineLanguage';
import frame from '../_kaida/seller-screen.module.css';
import { forgetPushOnThisDevice } from '../../_components/push-client';
import { KaidaIcon } from '../../_components/KaidaIcon';
import { PwaInstallRow } from '../../_components/PwaInstallRow';
import { PushToggle } from './PushToggle';
import { SellerFeedbackSummaryBlock } from './SellerFeedbackSummary';
import styles from './seller-more.module.css';

function formatPhone(e164: string) {
  const digits = e164.replace(/\D/g, '');
  if (digits.length !== 11 || !digits.startsWith('7')) return e164;
  return `+7 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9)}`;
}

// NAV+MORE+ICONS Wave 2B · Seller «Ещё»: compact account card, explicit Buyer-mode switch card,
// 2 quick-access priority cards (Актуальность + Статистика sheet backed by real SellerFeedbackSummaryBlock),
// grouped Management & Support/Language cards, compact legal links, and separated Logout card.
export function SellerMore({
  complaintsEnabled = false,
  supportTelegram = null,
  supportWhatsapp = null,
  archiveCount = null,
  hasPoints,
  awaitingComplaintsCount = null,
  initialPhone,
  initialStatsOpen = false,
}: {
  complaintsEnabled?: boolean;
  supportTelegram?: SupportTelegram | null;
  supportWhatsapp?: SupportWhatsapp | null;
  // seller-archive §4.3: «Архив · N», counted on the server for a signed-in Seller; null (no Seller) = no row.
  archiveCount?: number | null;
  // Undefined when rendered standalone in unit tests (treats stats as backed by SellerFeedbackSummaryBlock);
  // false when server confirmed seller has no trading points yet.
  hasPoints?: boolean;
  // Real awaiting complaints count when reports are enabled and seller has awaiting complaints; never fake 0.
  awaitingComplaintsCount?: number | null;
  initialPhone?: string | null;
  initialStatsOpen?: boolean;
}) {
  const { t } = useSellerI18n();
  const router = useRouter();
  const [phone, setPhone] = useState<string | null | undefined>(initialPhone);
  const [loggingOut, setLoggingOut] = useState(false);
  const [statsOpen, setStatsOpen] = useState(initialStatsOpen);
  const statsButtonRef = useRef<HTMLButtonElement>(null);
  const buyerModeHintId = useId();
  const actualityHintId = useId();
  const statsHintId = useId();

  useEffect(() => {
    if (initialPhone !== undefined) return;
    let alive = true;
    void fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (response) => response.ok ? await response.json() as { user: { phone: string } | null } : { user: null })
      .then((data) => { if (alive) setPhone(data.user?.phone ?? null); })
      .catch(() => { if (alive) setPhone(null); });
    return () => { alive = false; };
  }, [initialPhone]);

  async function logout() {
    setLoggingOut(true);
    clearTestModeClientCaches();
    announceSessionChange(false);
    try {
      await forgetPushOnThisDevice();
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (response.ok) {
        clearTestModeClientCaches();
        router.push('/more');
        router.refresh();
      }
    } finally {
      clearTestModeClientCaches();
      announceSessionChange();
      setLoggingOut(false);
    }
  }

  function closeStats() {
    setStatsOpen(false);
    window.setTimeout(() => statsButtonRef.current?.focus(), 0);
  }

  return (
    <Phone>
      <Bar title={t('cabinet.more')} />
      {phone === null ? <LoginRequired /> : (
        <main className={`body ${frame.list} ${styles.moreMain}`}>
          <div className={`card ${frame.moreProfileCard} ${styles.accountCard}`}>
            <div className={styles.accountAvatar} aria-hidden="true">
              <KaidaIcon name="user" size={20} />
            </div>
            <div className={frame.sourceBody}>
              {phone ? <div className={`ts num ${frame.sourceTitle}`}>{formatPhone(phone)}</div> : <div className="sk" style={{ height: 16, width: '60%' }} />}
              <p className={frame.cap}>{t('more.signedInWith')}</p>
            </div>
          </div>

          <Link
            href="/"
            className={styles.buyerModeCard}
            data-testid="seller-more-buyer-mode"
            aria-label={t('more.buyerModeTitle')}
            aria-describedby={buyerModeHintId}
          >
            <KaidaIcon name="switch-role" size={20} />
            <div className={styles.buyerModeBody}>
              <div className={styles.buyerModeTitle}>{t('more.buyerModeTitle')}</div>
              <p className={styles.buyerModeHint} id={buyerModeHintId}>{t('more.buyerModeHint')}</p>
            </div>
            <KaidaIcon name="right" size={20} />
          </Link>

          <div className={styles.quickGridWrap}>
            <div className={styles.quickGrid}>
              <Link
                href="/seller?actuality=1"
                className={styles.quickCard}
                data-testid="seller-more-actuality"
                aria-label={t('more.actualityTitle')}
                aria-describedby={actualityHintId}
              >
                <span className={styles.quickIconPill} aria-hidden="true">
                  <KaidaIcon name="clock" size={20} />
                </span>
                <div className={styles.quickBody}>
                  <span className={styles.quickTitle}>{t('more.actualityTitle')}</span>
                  <p className={styles.quickHint} id={actualityHintId}>{t('more.actualityHint')}</p>
                </div>
              </Link>

              <button
                ref={statsButtonRef}
                type="button"
                className={styles.quickCard}
                data-testid="seller-more-stats"
                aria-label={t('more.statsTitle')}
                aria-describedby={statsHintId}
                aria-haspopup="dialog"
                aria-expanded={statsOpen}
                onClick={() => setStatsOpen(true)}
              >
                <span className={styles.quickIconPill} aria-hidden="true">
                  <KaidaIcon name="chart" size={20} />
                </span>
                <div className={styles.quickBody}>
                  <span className={styles.quickTitle}>{t('more.statsTitle')}</span>
                  <p className={styles.quickHint} id={statsHintId}>{t('more.statsHint')}</p>
                </div>
              </button>
            </div>
          </div>

          <div className={`card ${frame.detailActions} ${styles.groupedCard} ${styles.managementCard}`} data-testid="seller-more-management-card">
            {complaintsEnabled && (
              <Link className={`li ${frame.detailActionRow}`} href="/seller/complaints?from=more" data-testid="more-complaints">
                <KaidaIcon name="flag" size={20} className="c2" />
                <div className={frame.sourceBody}>
                  <div className={`ts ${frame.sourceTitle}`}>{t('complaints.more')}</div>
                </div>
                {awaitingComplaintsCount !== null && awaitingComplaintsCount > 0 && (
                  <span className={`bd bd-p cnt ${styles.countBadge}`} data-testid="more-complaints-count">
                    {awaitingComplaintsCount}
                  </span>
                )}
                <KaidaIcon name="right" size={20} className="c2" />
              </Link>
            )}
            {archiveCount !== null && (
              <Link className={`li ${frame.detailActionRow}`} href="/seller/archive" data-testid="more-archive">
                <KaidaIcon name="archive-box" size={20} className="c2" />
                <div className={frame.sourceBody}>
                  <div className={`ts ${frame.sourceTitle}`}>
                    {archiveCount > 0 ? t('archive.chip', { count: archiveCount }) : t('archive.more')}
                  </div>
                </div>
                <KaidaIcon name="right" size={20} className="c2" />
              </Link>
            )}
            <PushToggle variant="row" grouped />
            <PwaInstallRow variant="seller" grouped />
          </div>

          <div className={`card ${frame.detailActions} ${styles.groupedCard} ${styles.supportCard}`} data-testid="seller-more-support-card">
            {supportTelegram && (
              <a
                className={`li ${frame.detailActionRow}`}
                href={supportTelegram.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="seller-more-support"
              >
                <KaidaIcon name="telegram" size={20} className="c2" />
                <div className={frame.sourceBody}>
                  <div className={`ts ${frame.sourceTitle}`}>{t('more.supportTelegram')}</div>
                </div>
                <KaidaIcon name="external" size={20} className="c2" />
              </a>
            )}
            {supportWhatsapp && (
              <a
                className={`li ${frame.detailActionRow}`}
                href={supportWhatsapp.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="seller-more-support-whatsapp"
              >
                <KaidaIcon name="whatsapp" size={20} className="c2" />
                <div className={frame.sourceBody}>
                  <div className={`ts ${frame.sourceTitle}`}>{t('more.supportWhatsapp')}</div>
                </div>
                <KaidaIcon name="external" size={20} className="c2" />
              </a>
            )}
            <InlineLanguage />
          </div>

          <div className={styles.legalLinks}>
            <Link className={styles.legalLink} href="/privacy" data-testid="seller-more-privacy">
              {t('more.privacy')}
            </Link>
            <Link className={styles.legalLink} href="/terms" data-testid="seller-more-terms">
              {t('more.terms')}
            </Link>
          </div>

          <div className={`card ${frame.detailActions} ${styles.logoutCard}`} data-testid="seller-more-logout-section">
            <button
              type="button"
              className={`li ${frame.detailActionRow}`}
              onClick={() => void logout()}
              disabled={loggingOut}
              aria-busy={loggingOut}
              data-testid="seller-more-logout"
            >
              {loggingOut ? <span className="spin c2" /> : <KaidaIcon name="logout" size={20} className="c2" />}
              <div className={frame.sourceBody}>
                <div className={`ts ${frame.sourceTitle}`}>
                  {loggingOut ? t('cabinet.loggingOut') : t('cabinet.logoutAccount')}
                </div>
              </div>
            </button>
          </div>
        </main>
      )}
      <Nav active="more" />
      {statsOpen && (
        <Sheet title={t('feedback.title')} onClose={closeStats}>
          <div className={styles.statsSheetBody} data-testid="seller-more-stats-sheet">
            {hasPoints === false ? (
              <p className={styles.statsUnavailable} data-testid="seller-more-stats-unavailable">
                {t('more.statsUnavailable')}
              </p>
            ) : (
              <SellerFeedbackSummaryBlock enabled={true} />
            )}
          </div>
        </Sheet>
      )}
    </Phone>
  );
}
