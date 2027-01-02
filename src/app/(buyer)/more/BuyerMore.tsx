'use client';

import Link from 'next/link';
import { announceSessionChange } from '../../_components/session-change';
import { clearTestModeClientCaches } from '../../_components/test-mode-cache';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { AuthModal } from '../../_components/AuthModal';
import { KaidaIcon } from '../../_components/KaidaIcon';
import { PwaInstallRow } from '../../_components/PwaInstallRow';
import { forgetPushOnThisDevice } from '../../_components/push-client';
import { Bar } from '../../seller/_kaida/ui';
import { InlineLanguage } from '../../seller/_kaida/InlineLanguage';
import type { SupportTelegram } from '@/modules/legal/support-telegram';
import type { SupportWhatsapp } from '@/modules/legal/support-whatsapp';
import { BuyerScreen } from '../_ui/buyer-ui';
import { useSellerEntry } from '../_ui/seller-entry';
import styles from './buyer-more.module.css';

// NAV+MORE+ICONS Wave 2B · Buyer «Ещё»: compact account card (signed-in or guest),
// 2 prominent quick-access cards («Для вас» + «Продавцам» / «Моя витрина»),
// grouped Help / Install / Support / InlineLanguage card, compact legal links, and signed-in-only Logout card.

function formatPhone(e164: string) {
  const digits = e164.replace(/\D/g, '');
  if (digits.length !== 11 || !digits.startsWith('7')) return e164;
  return `+7 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9)}`;
}

export function BuyerMore({
  supportTelegram = null,
  supportWhatsapp = null,
  initialPhone,
  initialIsSeller,
}: {
  supportTelegram?: SupportTelegram | null;
  supportWhatsapp?: SupportWhatsapp | null;
  initialPhone?: string | null;
  initialIsSeller?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const seller = useSellerEntry();
  const [phone, setPhone] = useState<string | null | undefined>(initialPhone);
  const [isSeller, setIsSeller] = useState<boolean>(initialIsSeller ?? false);
  const [signInOpen, setSignInOpen] = useState(false);
  const signInButton = useRef<HTMLButtonElement>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const forYouHintId = useId();
  const sellerHintId = useId();

  const loadUser = useCallback(async () => {
    try {
      const response = await fetch('/api/auth/me', { cache: 'no-store' });
      const data = response.ok ? await response.json() as { user: { phone: string } | null } : { user: null };
      const nextPhone = data.user?.phone ?? null;
      if (!nextPhone) return { phone: null, isSeller: false };
      const sellerRes = await fetch('/api/seller/me', { cache: 'no-store' }).catch(() => null);
      if (sellerRes?.ok) {
        const sellerData = await sellerRes.json() as { seller?: { id: string } | null };
        return { phone: nextPhone, isSeller: Boolean(sellerData.seller) };
      }
      return { phone: nextPhone, isSeller: false };
    } catch {
      return { phone: null, isSeller: false };
    }
  }, []);

  useEffect(() => {
    if (initialPhone !== undefined) return;
    let alive = true;
    void loadUser().then((next) => {
      if (!alive) return;
      setPhone(next.phone);
      setIsSeller(next.isSeller);
    });
    return () => { alive = false; };
  }, [loadUser, initialPhone]);

  async function logout() {
    setLoggingOut(true);
    clearTestModeClientCaches();
    announceSessionChange(false);
    try {
      await forgetPushOnThisDevice();
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (response.ok) {
        clearTestModeClientCaches();
        setPhone(null);
        setIsSeller(false);
        router.refresh();
      }
    } finally {
      clearTestModeClientCaches();
      announceSessionChange();
      setLoggingOut(false);
    }
  }

  const overlay = (
    <>
      {seller.modal}
      {signInOpen && (
        <AuthModal
          open
          // A dismissed sign-in returns focus to «Войти» (UX1A2).
          onClose={() => { setSignInOpen(false); window.setTimeout(() => signInButton.current?.focus(), 0); }}
          onAuthenticated={(user) => {
            setSignInOpen(false);
            setPhone(user.phone);
            void loadUser().then((next) => setIsSeller(next.isSeller));
            router.refresh();
          }}
        />
      )}
    </>
  );

  const sellerEntryTitle = isSeller ? t('buyer.myShowcase') : t('buyer.forSellers');
  const sellerEntryHint = isSeller ? t('more.myShowcaseHint') : t('more.forSellersHint');

  return (
    <BuyerScreen section="more" className={styles.screen} top={<Bar title={t('buyer.more')} />} overlay={overlay}>
      <main className={`body ${styles.body}`}>
        <div className={`card ${styles.accountCard}`}>
          {phone ? (
            <div className={`li ${styles.accountRow}`}>
              <div className={styles.avatar} aria-hidden="true">
                <KaidaIcon name="user" size={20} />
              </div>
              <div className="mid">
                <div className="ts num">{formatPhone(phone)}</div>
                <p className={styles.accountSub}>{t('more.signedInWith')}</p>
              </div>
            </div>
          ) : (
            <button
              ref={signInButton}
              type="button"
              className={`li ${styles.signInBtn}`}
              onClick={() => setSignInOpen(true)}
              disabled={phone === undefined}
            >
              <div className={`${styles.avatar} ${styles.avatarGuest}`} aria-hidden="true">
                <KaidaIcon name="user" size={20} />
              </div>
              <div className="mid">
                <div className="ts">{t('auth.signIn')}</div>
                <p className={styles.accountSub}>{t('buyer.signInHint')}</p>
              </div>
              <span className={styles.trailingIcon} aria-hidden="true">
                <KaidaIcon name="right" size={20} />
              </span>
            </button>
          )}
        </div>

        <div className={styles.quickGridWrap}>
          <div className={styles.quickGrid}>
            <Link
              href="/for-you"
              className={styles.quickCard}
              data-testid="buyer-more-for-you"
              aria-label={t('forYou.title')}
              aria-describedby={forYouHintId}
            >
              <span className={styles.quickIconPill} aria-hidden="true">
                <KaidaIcon name="sparkles" size={20} />
              </span>
              <div className={styles.quickBody}>
                <span className={styles.quickTitle}>{t('forYou.title')}</span>
                <p className={styles.quickHint} id={forYouHintId}>{t('more.forYouHint')}</p>
              </div>
            </Link>

            <a
              href="/seller"
              className={styles.quickCard}
              data-testid="buyer-more-seller-entry"
              aria-label={sellerEntryTitle}
              aria-describedby={sellerHintId}
              onClick={(event) => void seller.enter(event)}
            >
              <span className={styles.quickIconPill} aria-hidden="true">
                <KaidaIcon name="storefront" size={20} />
              </span>
              <div className={styles.quickBody}>
                <span className={styles.quickTitle}>{sellerEntryTitle}</span>
                <p className={styles.quickHint} id={sellerHintId}>{sellerEntryHint}</p>
              </div>
            </a>
          </div>
        </div>

        <div className={`card ${styles.groupedCard}`}>
          <Link href="/more/help" className={`li ${styles.row}`} data-testid="buyer-more-help">
            <span className={styles.rowIcon} aria-hidden="true">
              <KaidaIcon name="help-circle" size={20} />
            </span>
            <div className="mid">
              <div className={`ts ${styles.rowTitle}`}>{t('help.entry')}</div>
            </div>
            <span className={styles.trailingIcon} aria-hidden="true">
              <KaidaIcon name="right" size={20} />
            </span>
          </Link>

          <PwaInstallRow variant="buyer" grouped />

          {supportTelegram && (
            <a
              href={supportTelegram.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`li ${styles.row}`}
              data-testid="buyer-more-support"
            >
              <span className={styles.rowIcon} aria-hidden="true">
                <KaidaIcon name="telegram" size={20} />
              </span>
              <div className="mid">
                <div className={`ts ${styles.rowTitle}`}>{t('more.supportTelegram')}</div>
              </div>
              <span className={styles.trailingIcon} aria-hidden="true">
                <KaidaIcon name="external" size={20} />
              </span>
            </a>
          )}

          {supportWhatsapp && (
            <a
              href={supportWhatsapp.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`li ${styles.row}`}
              data-testid="buyer-more-support-whatsapp"
            >
              <span className={styles.rowIcon} aria-hidden="true">
                <KaidaIcon name="whatsapp" size={20} />
              </span>
              <div className="mid">
                <div className={`ts ${styles.rowTitle}`}>{t('more.supportWhatsapp')}</div>
              </div>
              <span className={styles.trailingIcon} aria-hidden="true">
                <KaidaIcon name="external" size={20} />
              </span>
            </a>
          )}

          <InlineLanguage />
        </div>

        <div className={styles.legalLinks}>
          <Link href="/privacy" className={styles.legalLink} data-testid="buyer-more-privacy">
            {t('more.privacy')}
          </Link>
          <Link href="/terms" className={styles.legalLink} data-testid="buyer-more-terms">
            {t('more.terms')}
          </Link>
        </div>

        {phone && (
          <div className={`card ${styles.logoutCard}`}>
            <button
              type="button"
              className={`li ${styles.logoutBtn}`}
              data-testid="buyer-more-logout"
              onClick={() => void logout()}
              disabled={loggingOut}
              aria-busy={loggingOut}
            >
              {loggingOut
                ? <span className="spin c2" />
                : <span className={styles.logoutIcon} aria-hidden="true"><KaidaIcon name="logout" size={20} /></span>}
              <div className="mid">
                <div className={`ts ${styles.rowTitle}`}>
                  {loggingOut ? t('cabinet.loggingOut') : t('more.logoutAccount')}
                </div>
              </div>
            </button>
          </div>
        )}
      </main>
    </BuyerScreen>
  );
}
