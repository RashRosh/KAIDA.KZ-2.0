'use client';

import Link from 'next/link';
import { announceSessionChange } from '../../_components/session-change';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { AuthModal } from '../../_components/AuthModal';
import { PwaInstallRow } from '../../_components/PwaInstallRow';
import { forgetPushOnThisDevice } from '../../_components/push-client';
import { Bar, Ic } from '../../seller/_kaida/ui';
import { InlineLanguage } from '../../seller/_kaida/InlineLanguage';
import type { SupportTelegram } from '@/modules/legal/support-telegram';
import type { SupportWhatsapp } from '@/modules/legal/support-whatsapp';
import { BuyerScreen } from '../_ui/buyer-ui';
import { SearchIcon } from '../_ui/SearchIcon';
import { useSellerEntry } from '../_ui/seller-entry';
import styles from './buyer-more.module.css';

// UI-33-01..03 · buyer «Ещё»: separated Logout with door-arrow icon at the bottom, clear role switch
// («Моя витрина» for existing sellers, «Продавцам» otherwise), external diagonal arrow for Telegram/WhatsApp,
// right chevron for internal links, and direct >=44px inline language toggle.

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
    announceSessionChange(false);
    try {
      await forgetPushOnThisDevice();
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (response.ok) {
        setPhone(null);
        setIsSeller(false);
        router.refresh();
      }
    } finally {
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

  return (
    <BuyerScreen section="more" className={styles.screen} top={<Bar title={t('buyer.more')} />} overlay={overlay}>
      <main className="body" style={{ gap: 12 }}>
        <div className="card" style={{ gap: 0, padding: '0 12px' }}>
          {phone ? (
            <div className="li">
              <div className="lic p" style={{ borderRadius: 20 }}><Ic name="user" /></div>
              <div className="mid"><div className="ts num">{formatPhone(phone)}</div><p className="c">{t('more.signedInWith')}</p></div>
            </div>
          ) : (
            <button ref={signInButton} type="button" className="li" onClick={() => setSignInOpen(true)} disabled={phone === undefined} style={{ background: 'transparent', border: 0 }}>
              <Ic name="user" className="c2" />
              <div className="mid"><div className="ts">{t('auth.signIn')}</div><p className="c">{t('buyer.signInHint')}</p></div>
              <span className={styles.trailingIcon} aria-hidden="true"><SearchIcon name="right" size={20} /></span>
            </button>
          )}
        </div>
        <div className="card" style={{ gap: 0, padding: '0 12px' }}>
          <InlineLanguage />
          <a
            className="li"
            href="/seller"
            data-testid="buyer-more-seller-entry"
            onClick={(event) => void seller.enter(event)}
            style={{ textDecoration: 'none', color: 'inherit', borderTop: '1px solid var(--line)' }}
          >
            <Ic name="store" className="c2" />
            <div className="mid"><div className="ts">{isSeller ? t('buyer.myShowcase') : t('buyer.forSellers')}</div></div>
            <span className={styles.trailingIcon} aria-hidden="true"><SearchIcon name="right" size={20} /></span>
          </a>
          <Link href="/more/help" className="li" data-testid="buyer-more-help" style={{ textDecoration: 'none', color: 'inherit', borderTop: '1px solid var(--line)' }}>
            <Ic name="info" className="c2" />
            <div className="mid"><div className="ts">{t('help.entry')}</div></div>
            <span className={styles.trailingIcon} aria-hidden="true"><SearchIcon name="right" size={20} /></span>
          </Link>
          <PwaInstallRow variant="buyer" />
          {supportTelegram && (
            <a
              href={supportTelegram.url}
              target="_blank"
              rel="noopener noreferrer"
              className="li"
              data-testid="buyer-more-support"
              style={{ textDecoration: 'none', color: 'inherit', borderTop: '1px solid var(--line)' }}
            >
              <span className={styles.rowIcon} aria-hidden="true"><SearchIcon name="telegram" /></span>
              <div className="mid"><div className="ts">{t('more.supportTelegram')}</div></div>
              <span className={styles.trailingIcon} aria-hidden="true"><SearchIcon name="external" size={20} /></span>
            </a>
          )}
          {supportWhatsapp && (
            <a
              href={supportWhatsapp.url}
              target="_blank"
              rel="noopener noreferrer"
              className="li"
              data-testid="buyer-more-support-whatsapp"
              style={{ textDecoration: 'none', color: 'inherit', borderTop: '1px solid var(--line)' }}
            >
              <span className={styles.rowIcon} aria-hidden="true"><SearchIcon name="whatsapp" /></span>
              <div className="mid"><div className="ts">{t('more.supportWhatsapp')}</div></div>
              <span className={styles.trailingIcon} aria-hidden="true"><SearchIcon name="external" size={20} /></span>
            </a>
          )}
          <Link href="/privacy" className="li" data-testid="buyer-more-privacy" style={{ textDecoration: 'none', color: 'inherit', borderTop: '1px solid var(--line)' }}>
            <Ic name="shield" className="c2" />
            <div className="mid"><div className="ts">{t('more.privacy')}</div></div>
            <span className={styles.trailingIcon} aria-hidden="true"><SearchIcon name="right" size={20} /></span>
          </Link>
          <Link href="/terms" className="li" data-testid="buyer-more-terms" style={{ textDecoration: 'none', color: 'inherit', borderTop: '1px solid var(--line)' }}>
            <Ic name="scale" className="c2" />
            <div className="mid"><div className="ts">{t('more.terms')}</div></div>
            <span className={styles.trailingIcon} aria-hidden="true"><SearchIcon name="right" size={20} /></span>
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
                : <span className={styles.logoutIcon} aria-hidden="true"><SearchIcon name="logout" size={22} /></span>}
              <div className="mid"><div className="ts">{loggingOut ? t('cabinet.loggingOut') : t('more.logoutAccount')}</div></div>
            </button>
          </div>
        )}
      </main>
    </BuyerScreen>
  );
}
