'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Bar, LoadError, Phone, SkeletonRows, Toast, TOAST_MS } from '../../seller/_kaida/ui';

type AllowlistEntry = {
  phoneE164: string;
  note: string;
  createdAt: string;
};

type ManualOtpEvent = {
  id: string;
  targetPhoneE164: string;
  purpose: 'login' | 'point_contact';
  reason: string;
  createdAt: string;
};

type PilotAccessPayload = {
  mode: 'off' | 'allowlist';
  envPhones: string[];
  entries: AllowlistEntry[];
  recentManualOtpEvents: ManualOtpEvent[];
};

type RevealedOtp = {
  phoneE164: string;
  purpose: 'login' | 'point_contact';
  code: string;
  expiresAt: string;
};

const PRESET_REASONS = [
  'Нет Telegram при онбординге',
  'Сбой доставки кода в Telegram',
  'Доп. номер точки без Telegram',
] as const;

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('ru-KZ', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function OperatorPilotAccess() {
  const router = useRouter();
  const [data, setData] = useState<PilotAccessPayload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [toast, setToast] = useState<string | null>(null);

  // Manual OTP state
  const [otpPhone, setOtpPhone] = useState('');
  const [otpReason, setOtpReason] = useState<string>(PRESET_REASONS[0]);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [revealed, setRevealed] = useState<RevealedOtp | null>(null);

  // Allowlist state
  const [addPhone, setAddPhone] = useState('');
  const [addNote, setAddNote] = useState('');
  const [allowlistBusy, setAllowlistBusy] = useState(false);
  const [allowlistError, setAllowlistError] = useState('');

  const load = useCallback(async () => {
    setState((prev) => (prev === 'ready' ? prev : 'loading'));
    try {
      const response = await fetch('/api/operator/pilot/allowlist', { cache: 'no-store' });
      if (!response.ok) throw new Error('load');
      const payload = await response.json() as PilotAccessPayload;
      setData(payload);
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function handleRevealOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOtpError('');
    setRevealed(null);
    setOtpBusy(true);
    try {
      const response = await fetch('/api/operator/pilot/manual-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: otpPhone, reason: otpReason }),
      });
      const payload = await response.json().catch(() => null) as (RevealedOtp & { error?: { message?: string } }) | null;
      if (!response.ok || !payload?.code) {
        setOtpError(payload?.error?.message ?? 'Не удалось получить активный код.');
        return;
      }
      setRevealed(payload);
      setToast('Код показан один раз и записан в журнал аудита');
      await load();
    } catch {
      setOtpError('Не удалось выполнить запрос. Повторите.');
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleAddAllowlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAllowlistError('');
    setAllowlistBusy(true);
    try {
      const response = await fetch('/api/operator/pilot/allowlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: addPhone, note: addNote }),
      });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setAllowlistError(payload?.error?.message ?? 'Не удалось добавить номер.');
        return;
      }
      setAddPhone('');
      setAddNote('');
      setToast('Номер добавлен в пилотный список продавцов');
      await load();
    } catch {
      setAllowlistError('Не удалось выполнить запрос. Повторите.');
    } finally {
      setAllowlistBusy(false);
    }
  }

  async function handleRemoveAllowlist(phoneE164: string) {
    setAllowlistError('');
    setAllowlistBusy(true);
    try {
      const response = await fetch('/api/operator/pilot/allowlist', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneE164 }),
      });
      if (!response.ok) {
        setAllowlistError('Не удалось убрать номер.');
        return;
      }
      setToast('Номер убран из пилотного списка');
      await load();
    } catch {
      setAllowlistError('Не удалось выполнить запрос. Повторите.');
    } finally {
      setAllowlistBusy(false);
    }
  }

  return (
    <Phone>
      <Bar title="Пилот · Доступ" onBack={() => router.push('/operator')} />
      <main className="body" data-testid="operator-pilot-access" style={{ gap: 16, overflowWrap: 'anywhere' }}>
        {state === 'loading' && <SkeletonRows rows={3} />}
        {state === 'error' && <LoadError title="Не удалось загрузить настройки пилота" onRetry={() => void load()} />}
        {state === 'ready' && data && (
          <>
            <section className="card" style={{ padding: 14, borderRadius: 12, gap: 12 }}>
              <h2 className="h3" style={{ margin: 0 }}>Ручная выдача активного кода</h2>
              <p className="c c2" style={{ margin: 0, lineHeight: 1.45 }}>
                Только для приглашённых или действующих продавцов пилота. Попросите продавца сначала нажать «Получить код» на сайте, затем покажите код один раз.
              </p>
              <form onSubmit={handleRevealOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="fld">
                  <label htmlFor="manual-otp-phone">Телефон продавца или точки</label>
                  <input
                    id="manual-otp-phone"
                    className="inp"
                    type="tel"
                    inputMode="tel"
                    placeholder="+7 700 123 45 67"
                    value={otpPhone}
                    onChange={(event) => setOtpPhone(event.target.value)}
                    disabled={otpBusy}
                  />
                </div>
                <div className="fld">
                  <label htmlFor="manual-otp-reason">Причина (пишется в аудит)</label>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {PRESET_REASONS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`chip${otpReason === preset ? ' on' : ''}`}
                        style={{ minHeight: 44, whiteSpace: 'normal', textAlign: 'left' }}
                        onClick={() => setOtpReason(preset)}
                        disabled={otpBusy}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    id="manual-otp-reason"
                    className="inp"
                    type="text"
                    maxLength={200}
                    value={otpReason}
                    onChange={(event) => setOtpReason(event.target.value)}
                    disabled={otpBusy}
                  />
                </div>
                {otpError && (
                  <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
                    <p className="c" style={{ color: 'var(--ink)', margin: 0 }}>{otpError}</p>
                  </div>
                )}
                <button
                  type="submit"
                  className="btn btn-p lg w"
                  disabled={otpBusy || !otpPhone.trim() || !otpReason.trim()}
                  data-testid="operator-reveal-otp-submit"
                  style={{ minHeight: 52 }}
                >
                  {otpBusy ? 'Проверяем…' : 'Показать активный код для входа'}
                </button>
              </form>
              {revealed && (
                <div
                  className="banner info"
                  role="status"
                  data-testid="operator-revealed-otp"
                  style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 6 }}
                >
                  <span className="c">
                    Активный код ({revealed.purpose === 'point_contact' ? 'контакт точки' : 'вход'}) для {revealed.phoneE164}:
                  </span>
                  <strong
                    className="h2 num"
                    data-testid="operator-revealed-otp-code"
                    style={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '0.12em' }}
                  >
                    {revealed.code}
                  </strong>
                  <span className="c c2">
                    Продиктуйте код продавцу сейчас. Повторно показать этот код невозможно; действует до {formatDateTime(revealed.expiresAt)}.
                  </span>
                  <button
                    type="button"
                    className="btn btn-g sm"
                    style={{ alignSelf: 'flex-start', minHeight: 44 }}
                    onClick={() => setRevealed(null)}
                  >
                    Скрыть с экрана
                  </button>
                </div>
              )}
            </section>

            <section className="card" style={{ padding: 14, borderRadius: 12, gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="h3" style={{ margin: 0 }}>Пилотный список продавцов</h2>
                <span className="bd" data-testid="pilot-allowlist-mode">
                  Режим: {data.mode === 'allowlist' ? 'по приглашению' : 'открыт'}
                </span>
              </div>
              <form onSubmit={handleAddAllowlist} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="fld">
                  <label htmlFor="allowlist-phone">Номер продавца (+7…)</label>
                  <input
                    id="allowlist-phone"
                    className="inp"
                    type="tel"
                    inputMode="tel"
                    placeholder="+7 700 123 45 67"
                    value={addPhone}
                    onChange={(event) => setAddPhone(event.target.value)}
                    disabled={allowlistBusy}
                  />
                </div>
                <div className="fld">
                  <label htmlFor="allowlist-note">Заметка (необязательно)</label>
                  <input
                    id="allowlist-note"
                    className="inp"
                    type="text"
                    maxLength={200}
                    placeholder="Рынок / имя точки"
                    value={addNote}
                    onChange={(event) => setAddNote(event.target.value)}
                    disabled={allowlistBusy}
                  />
                </div>
                {allowlistError && (
                  <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
                    <p className="c" style={{ color: 'var(--ink)', margin: 0 }}>{allowlistError}</p>
                  </div>
                )}
                <button
                  type="submit"
                  className="btn btn-o lg w"
                  disabled={allowlistBusy || !addPhone.trim()}
                  data-testid="allowlist-add-submit"
                  style={{ minHeight: 48 }}
                >
                  Добавить продавца в пилот
                </button>
              </form>

              {data.entries.length === 0 ? (
                <p className="c c2" style={{ margin: 0 }}>В базе пока нет приглашённых номеров.</p>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="allowlist-entries">
                  {data.entries.map((entry) => (
                    <li
                      key={entry.phoneE164}
                      data-testid={`allowlist-row-${entry.phoneE164}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                        paddingTop: 8,
                        borderTop: '1px solid var(--line)',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span className="ts num">{entry.phoneE164}</span>
                        {entry.note && <span className="c c2">{entry.note}</span>}
                      </div>
                      <button
                        type="button"
                        className="btn btn-g sm"
                        style={{ minHeight: 44, color: 'var(--danger)' }}
                        onClick={() => void handleRemoveAllowlist(entry.phoneE164)}
                        disabled={allowlistBusy}
                        data-testid={`allowlist-remove-${entry.phoneE164}`}
                      >
                        Убрать
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {data.envPhones.length > 0 && (
                <div style={{ paddingTop: 8, borderTop: '1px solid var(--line)' }}>
                  <p className="c c2" style={{ margin: '0 0 4px' }}>Из переменной окружения (PILOT_SELLER_PHONES):</p>
                  <p className="c num" style={{ margin: 0 }}>{data.envPhones.join(', ')}</p>
                </div>
              )}
            </section>

            <section className="card" style={{ padding: 14, borderRadius: 12, gap: 8 }}>
              <h2 className="h3" style={{ margin: 0 }}>Последние ручные выдачи</h2>
              {data.recentManualOtpEvents.length === 0 ? (
                <p className="c c2" style={{ margin: 0 }}>Ручных выдач пока не было.</p>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="manual-otp-audit-list">
                  {data.recentManualOtpEvents.map((item) => (
                    <li
                      key={item.id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        paddingTop: 8,
                        borderTop: '1px solid var(--line)',
                      }}
                    >
                      <span className="ts num">
                        {item.targetPhoneE164} · {item.purpose === 'point_contact' ? 'контакт точки' : 'вход'}
                      </span>
                      <span className="c c2">{item.reason} · {formatDateTime(item.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
      {toast && <Toast>{toast}</Toast>}
    </Phone>
  );
}
