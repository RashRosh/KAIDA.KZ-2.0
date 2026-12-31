'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { SellerView } from '@/modules/sellers/contracts/seller.contract';
import type { SupportTelegram } from '@/modules/legal/support-telegram';
import type { SupportWhatsapp } from '@/modules/legal/support-whatsapp';
import { SellerTradingPoints } from './SellerTradingPoints';
import { PilotSellerInviteOnly } from './PilotSellerInviteOnly';
import { Bar, LoadError, LoginRequired, Phone } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';

type SellerState =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'error' }
  | { kind: 'ready'; seller: SellerView | null; pilotSellerAllowed: boolean };

function useOwnedSeller() {
  const { locale } = useSellerI18n();
  const [state, setState] = useState<SellerState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(`/api/seller/me?locale=${locale}`, { cache: 'no-store' });
        if (!alive) return;
        if (response.status === 401) {
          setState({ kind: 'anonymous' });
          return;
        }
        if (!response.ok) throw new Error('seller');
        const data = await response.json() as { seller: SellerView | null; pilotSellerAllowed?: boolean };
        if (alive) setState({ kind: 'ready', seller: data.seller, pilotSellerAllowed: data.pilotSellerAllowed ?? true });
      } catch {
        if (alive) setState({ kind: 'error' });
      }
    })();
    return () => { alive = false; };
  }, [locale, attempt]);
  return {
    state,
    setSeller: (seller: SellerView) => setState({ kind: 'ready', seller, pilotSellerAllowed: true }),
    retry: () => { setState({ kind: 'loading' }); setAttempt((value) => value + 1); },
  };
}

// AI-S12 «Мои точки»: loading, sign-in and error states around the list and the point screen.
export function SellerPointsSection({ textInputEnabled = false, voiceInputEnabled = false, photoInputEnabled = false, supportTelegram = null, supportWhatsapp = null }: { textInputEnabled?: boolean; voiceInputEnabled?: boolean; photoInputEnabled?: boolean; supportTelegram?: SupportTelegram | null; supportWhatsapp?: SupportWhatsapp | null }) {
  const { t } = useSellerI18n();
  const router = useRouter();
  // seller-ai-text-real-parser §16: opened from the text list without a point — create one, then go back to the list
  // with that point selected (its text is kept in the tab); cancelling also goes back, the text stays.
  const fromTextInput = useSearchParams().get('return') === 'text-input';
  const { state, setSeller, retry } = useOwnedSeller();
  if (state.kind === 'ready') {
    if (!state.seller && !state.pilotSellerAllowed) {
      return <PilotSellerInviteOnly activeTab="points" title={t('points.title')} supportTelegram={supportTelegram} supportWhatsapp={supportWhatsapp} />;
    }
    return (
      <SellerTradingPoints
        seller={state.seller}
        onSellerChange={setSeller}
        autoOpenAdd={state.seller === null || fromTextInput}
        textInputEnabled={textInputEnabled}
        voiceInputEnabled={voiceInputEnabled}
        photoInputEnabled={photoInputEnabled}
        onLocationCreated={fromTextInput ? (location) => router.push(`/seller/text-input?point=${location.id}`) : undefined}
        onClose={fromTextInput ? (result) => { if (result === 'cancelled') router.push('/seller/text-input'); } : undefined}
      />
    );
  }
  return (
    <Phone>
      <Bar title={t('points.title')} />
      {state.kind === 'anonymous' ? <LoginRequired /> : (
        <main className="body" style={{ gap: 10 }} aria-busy={state.kind === 'loading' || undefined}>
          {state.kind === 'error' ? <LoadError title={t('seller.loadError')} onRetry={retry} /> : (
            <>
              <span className="vh" role="status">{t('cabinet.loading')}</span>
              {[0, 1].map((index) => (
                <div key={index} className="card" style={{ flexDirection: 'row', gap: 12 }} aria-hidden="true">
                  <div className="sk" style={{ width: 40, height: 40, borderRadius: 6 }} />
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="sk" style={{ height: 14, width: '70%' }} /><div className="sk" style={{ height: 14, width: '45%' }} />
                  </div>
                </div>
              ))}
            </>
          )}
        </main>
      )}
      <Nav active="points" />
    </Phone>
  );
}
