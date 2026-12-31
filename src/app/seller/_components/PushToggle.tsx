'use client';

import { useEffect, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import { currentPushState, enablePush, type PushState } from '../../_components/push-client';
import { KaidaIcon } from '../../_components/KaidaIcon';
import frame from '../_kaida/seller-screen.module.css';

// actuality-reminders: «Напоминать об обновлении товаров» in the actuality task (compact) and on «Ещё» (a list row).
// The browser asks for permission only after the tap; nothing is shown while push is not configured on the server.
const hintKey: Partial<Record<PushState, MessageKey>> = {
  denied: 'push.denied',
  unsupported: 'push.unsupported',
  'ios-home': 'push.iosHome',
};

export function resolvePushCopyKeys(state: PushState): { labelKey: MessageKey; hintKey: MessageKey } {
  return {
    labelKey: state === 'on' ? 'push.on' : 'push.enable',
    hintKey: hintKey[state] ?? 'push.enableHint',
  };
}

export function PushToggle({ variant, grouped = false }: { variant: 'task' | 'row'; grouped?: boolean }) {
  const { t } = useSellerI18n();
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void currentPushState().then((next) => { if (alive) setState(next); }).catch(() => { if (alive) setState('hidden'); });
    return () => { alive = false; };
  }, []);

  if (state === 'loading' || state === 'hidden') return null;

  async function enable() {
    setBusy(true);
    setFailed(false);
    try {
      setState(await enablePush());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const copy = resolvePushCopyKeys(state);
  const hint = hintKey[state];
  const error = failed && <p className="c" role="alert" style={{ color: 'var(--danger)' }}>{t('push.error')}</p>;

  if (variant === 'task') {
    if (state === 'on') return null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="push-toggle-task">
        {state === 'off' && (
          <button type="button" className={`btn btn-g sm ${frame.inlineActionBtn}`} onClick={() => void enable()} disabled={busy}>
            <KaidaIcon name="bell" size={16} />{t(copy.labelKey)}
          </button>
        )}
        {hint && (
          <p className="c c2" data-testid={state === 'denied' ? 'push-denied-hint' : undefined}>
            {t(hint)}
          </p>
        )}
        {error}
      </div>
    );
  }

  const rowButton = (
    <button
      type="button"
      className={`li ${frame.detailActionRow}`}
      onClick={() => void enable()}
      disabled={busy || state !== 'off'}
      aria-busy={busy}
      data-testid={grouped ? 'push-toggle-row' : undefined}
    >
      <KaidaIcon name="bell" size={20} className={state === 'on' ? 'pt' : 'c2'} />
      <div className={frame.sourceBody}>
        <div className={`ts ${frame.sourceTitle}`}>{t(copy.labelKey)}</div>
        <p className={frame.sourceHint} data-testid={state === 'denied' ? 'push-denied-hint' : undefined}>
          {t(copy.hintKey)}
        </p>
        {error}
      </div>
    </button>
  );

  if (grouped) return rowButton;

  return (
    <div className={`card ${frame.detailActions}`} data-testid="push-toggle-row">
      {rowButton}
    </div>
  );
}
