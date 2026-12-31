'use client';

import Link from 'next/link';
import type { SupportTelegram } from '@/modules/legal/support-telegram';
import type { SupportWhatsapp } from '@/modules/legal/support-whatsapp';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import { Bar, type NavSection, Phone } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';

export function PilotSellerInviteOnly({
  activeTab,
  title,
  supportTelegram = null,
  supportWhatsapp = null,
}: {
  activeTab: NavSection;
  title: string;
  supportTelegram?: SupportTelegram | null;
  supportWhatsapp?: SupportWhatsapp | null;
}) {
  const { t } = useSellerI18n();
  return (
    <Phone>
      <Bar title={title} />
      <main className={`body ${frame.list}`} data-testid="pilot-seller-invite-only">
        <section
          className="card"
          style={{
            padding: 16,
            borderRadius: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            overflowWrap: 'anywhere',
          }}
        >
          <h2 className="h3" style={{ margin: 0 }}>{t('pilotSeller.title')}</h2>
          <p className="t c2" style={{ margin: 0, lineHeight: 1.5 }}>{t('pilotSeller.body')}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
            {supportTelegram && (
              <a
                className="btn btn-o lg w"
                href={supportTelegram.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="pilot-seller-support"
                style={{ minHeight: 52 }}
              >
                <SellerIcon name="telegram" size={20} />
                <span>{t('pilotSeller.supportCta')}</span>
              </a>
            )}
            {supportWhatsapp && (
              <a
                className="btn btn-o lg w"
                href={supportWhatsapp.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="pilot-seller-support-whatsapp"
                style={{ minHeight: 52 }}
              >
                <SellerIcon name="whatsapp" size={20} />
                <span>{t('pilotSeller.supportWhatsappCta')}</span>
              </a>
            )}
            <Link
              className="btn btn-p lg w"
              href="/"
              data-testid="pilot-seller-back"
              style={{ minHeight: 52 }}
            >
              {t('pilotSeller.backToSearch')}
            </Link>
          </div>
        </section>
      </main>
      <Nav active={activeTab} />
    </Phone>
  );
}
