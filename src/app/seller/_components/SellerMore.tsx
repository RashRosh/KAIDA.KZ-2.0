'use client';

import Link from 'next/link';
import { announceSessionChange } from '../../_components/session-change';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { Bar, LoginRequired, Nav, Phone } from '../_kaida/ui';
import { InlineLanguage } from '../_kaida/InlineLanguage';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { forgetPushOnThisDevice } from '../../_components/push-client';
import { PushToggle } from './PushToggle';

function formatPhone(e164: string) {
  const digits = e164.replace(/\D/g, '');
  if (digits.length !== 11 || !digits.startsWith('7')) return e164;
  return `+7 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9)}`;
}

// AI-S19 · More: the account, «Добавить списком», language, the way back to the buyer screens and sign-out.
// One account serves both roles (PO, 2026-09-29): sign-out lands on the buyer «Ещё», where «Войти» shows it took effect.
export function SellerMore({ complaintsEnabled = false }: { complaintsEnabled?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [phone, setPhone] = useState<string | null | undefined>(undefined);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (response) => response.ok ? await response.json() as { user: { phone: string } | null } : { user: null })
      .then((data) => { if (alive) setPhone(data.user?.phone ?? null); })
      .catch(() => { if (alive) setPhone(null); });
    return () => { alive = false; };
  }, []);

  async function logout() {
    setLoggingOut(true);
    announceSessionChange(false);
    try {
      await forgetPushOnThisDevice();
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (response.ok) {
        router.push('/more');
        router.refresh();
      }
    } finally {
      announceSessionChange();
      setLoggingOut(false);
    }
  }

  return (
    <Phone>
      <Bar title={t('cabinet.more')} />
      {phone === null ? <LoginRequired /> : (
        <main className={`body ${frame.list}`}>
          <div className={`card ${frame.moreProfileCard}`}>
            <div className={frame.pointPin} style={{ borderRadius: '50%' }} aria-hidden="true"><SellerIcon name="user" size={20} /></div>
            <div className={frame.sourceBody}>
              {phone ? <div className={`ts num ${frame.sourceTitle}`}>{formatPhone(phone)}</div> : <div className="sk" style={{ height: 16, width: '60%' }} />}
              <p className={frame.cap}>{t('more.signedInWith')}</p>
            </div>
          </div>
          <div className={`card ${frame.detailActions}`}>
            <Link className={`li ${frame.detailActionRow}`} href="/seller/batch">
              <SellerIcon name="layers" size={20} className="c2" /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t('cabinet.batch')}</div></div><SellerIcon name="right" />
            </Link>
            {complaintsEnabled && (
              <Link className={`li ${frame.detailActionRow}`} href="/seller/complaints" data-testid="more-complaints">
                <SellerIcon name="alert" size={20} className="c2" /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t('complaints.more')}</div></div><SellerIcon name="right" />
              </Link>
            )}
          </div>
          <PushToggle variant="row" />
          <div className={`card ${frame.detailActions}`}>
            <InlineLanguage />
            <Link className={`li ${frame.detailActionRow}`} href="/">
              <SellerIcon name="search" size={20} className="c2" /><div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{t('cabinet.buyerEntry')}</div></div><SellerIcon name="right" />
            </Link>
            <button type="button" className={`li ${frame.detailActionRow}`} onClick={() => void logout()} disabled={loggingOut} aria-busy={loggingOut}>
              {loggingOut ? <span className="spin c2" /> : <SellerIcon name="left" size={20} className="c2" />}<div className={frame.sourceBody}><div className={`ts ${frame.sourceTitle}`}>{loggingOut ? t('cabinet.loggingOut') : t('cabinet.logout')}</div></div>
            </button>
          </div>
        </main>
      )}
      <Nav active="more" />
    </Phone>
  );
}
