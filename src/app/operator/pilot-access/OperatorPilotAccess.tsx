'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { normalizeKzPhone } from '@/modules/identity/phone/normalize-phone';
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

export type ManualOtpValidationErrors = { phone?: string; reason?: string };

export function validateManualOtpInput(phone: string, reason: string): ManualOtpValidationErrors {
  const errors: ManualOtpValidationErrors = {};
  const trimmedPhone = phone.trim();
  if (!trimmedPhone) {
    errors.phone = 'Введите номер телефона продавца или точки.';
  } else {
    try {
      normalizeKzPhone(trimmedPhone);
    } catch {
      errors.phone = 'После +7 нужно 10 цифр — проверьте номер получателя.';
    }
  }
  if (!reason.trim()) {
    errors.reason = 'Укажите причину выдачи кода для журнала аудита.';
  }
  return errors;
}

export function validateAllowlistPhoneInput(phone: string): string | null {
  const trimmedPhone = phone.trim();
  if (!trimmedPhone) return 'Введите номер продавца для добавления в пилот.';
  try {
    normalizeKzPhone(trimmedPhone);
    return null;
  } catch {
    return 'После +7 нужно 10 цифр — проверьте номер продавца.';
  }
}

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
  const [otpFieldErrors, setOtpFieldErrors] = useState<ManualOtpValidationErrors>({});
  const [otpError, setOtpError] = useState('');
  const [revealed, setRevealed] = useState<RevealedOtp | null>(null);
  const otpPhoneRef = useRef<HTMLInputElement>(null);
  const otpReasonRef = useRef<HTMLInputElement>(null);

  // Allowlist state
  const [addPhone, setAddPhone] = useState('');
  const [addNote, setAddNote] = useState('');
  const [allowlistBusy, setAllowlistBusy] = useState(false);
  const [addPhoneError, setAddPhoneError] = useState('');
  const [allowlistError, setAllowlistError] = useState('');
  const addPhoneRef = useRef<HTMLInputElement>(null);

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
    const validation = validateManualOtpInput(otpPhone, otpReason);
    setOtpFieldErrors(validation);
    setOtpError('');
    setRevealed(null);
    if (validation.phone || validation.reason) {
      if (validation.phone) otpPhoneRef.current?.focus();
      else otpReasonRef.current?.focus();
      return;
    }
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
    const phoneValidation = validateAllowlistPhoneInput(addPhone);
    setAddPhoneError(phoneValidation ?? '');
    setAllowlistError('');
    if (phoneValidation) {
      addPhoneRef.current?.focus();
      return;
    }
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
      setAddPhoneError('');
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

  const otpPhoneDescribedBy = ['manual-otp-phone-hint', otpFieldErrors.phone ? 'manual-otp-phone-error' : null].filter(Boolean).join(' ');
  const otpReasonDescribedBy = ['manual-otp-reason-hint', otpFieldErrors.reason ? 'manual-otp-reason-error' : null].filter(Boolean).join(' ');
  const allowlistPhoneDescribedBy = ['allowlist-phone-hint', addPhoneError ? 'allowlist-phone-error' : null].filter(Boolean).join(' ');

  return (
    <Phone>
      <Bar title="Пилот · Доступ" onBack={() => router.push('/operator')} />
      <main className="body" data-testid="operator-pilot-access" style={{ gap: 16, overflowWrap: 'anywhere' }}>
        {state === 'loading' && <SkeletonRows rows={3} />}
        {state === 'error' && <LoadError title="Не удалось загрузить настройки пилота" onRetry={() => void load()} />}
        {state === 'ready' && data && (
          <>
            <section className="card" aria-labelledby="pilot-manual-otp-heading" style={{ padding: 14, borderRadius: 12, gap: 12 }}>
              <h2 id="pilot-manual-otp-heading" className="h3" style={{ margin: 0 }}>1. Ручная выдача активного кода</h2>
              <p className="c c2" style={{ margin: 0, lineHeight: 1.45 }}>
                Только для приглашённых или действующих продавцов пилота. Попросите продавца сначала нажать «Получить код» на сайте, затем проверьте номер и покажите код один раз.
              </p>
              <form onSubmit={handleRevealOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <legend className="ov" style={{ marginBottom: 4 }}>Получатель и причина выдачи</legend>
                  <div className="fld">
                    <label htmlFor="manual-otp-phone">Телефон продавца или точки</label>
                    <input
                      ref={otpPhoneRef}
                      id="manual-otp-phone"
                      className={`inp${otpFieldErrors.phone ? ' er' : ''}`}
                      type="tel"
                      inputMode="tel"
                      placeholder="+7 700 123 45 67"
                      value={otpPhone}
                      onChange={(event) => {
                        setOtpPhone(event.target.value);
                        if (otpFieldErrors.phone) setOtpFieldErrors((prev) => ({ ...prev, phone: undefined }));
                      }}
                      disabled={otpBusy}
                      aria-invalid={otpFieldErrors.phone ? true : undefined}
                      aria-describedby={otpPhoneDescribedBy}
                    />
                    <p id="manual-otp-phone-hint" className="hint">Сверьте номер с продавцом перед показом кода.</p>
                    {otpFieldErrors.phone && (
                      <p id="manual-otp-phone-error" className="emsg" role="alert" data-testid="manual-otp-phone-error">
                        <span className="ic i-alert" aria-hidden="true" />
                        {otpFieldErrors.phone}
                      </p>
                    )}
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
                          onClick={() => {
                            setOtpReason(preset);
                            if (otpFieldErrors.reason) setOtpFieldErrors((prev) => ({ ...prev, reason: undefined }));
                          }}
                          disabled={otpBusy}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <input
                      ref={otpReasonRef}
                      id="manual-otp-reason"
                      className={`inp${otpFieldErrors.reason ? ' er' : ''}`}
                      type="text"
                      maxLength={200}
                      value={otpReason}
                      onChange={(event) => {
                        setOtpReason(event.target.value);
                        if (otpFieldErrors.reason) setOtpFieldErrors((prev) => ({ ...prev, reason: undefined }));
                      }}
                      disabled={otpBusy}
                      aria-invalid={otpFieldErrors.reason ? true : undefined}
                      aria-describedby={otpReasonDescribedBy}
                    />
                    <p id="manual-otp-reason-hint" className="hint">Обязательна для журнала. Сам код в аудит не сохраняется.</p>
                    {otpFieldErrors.reason && (
                      <p id="manual-otp-reason-error" className="emsg" role="alert" data-testid="manual-otp-reason-error">
                        <span className="ic i-alert" aria-hidden="true" />
                        {otpFieldErrors.reason}
                      </p>
                    )}
                  </div>
                </fieldset>
                {otpError && (
                  <div className="banner err" role="alert" data-testid="manual-otp-form-error" style={{ padding: '10px 12px', borderRadius: 10 }}>
                    <p className="c" style={{ color: 'var(--ink)', margin: 0 }}>{otpError}</p>
                  </div>
                )}
                <button
                  type="submit"
                  className="btn btn-p lg w"
                  disabled={otpBusy}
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

            <section className="card" aria-labelledby="pilot-allowlist-heading" style={{ padding: 14, borderRadius: 12, gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <h2 id="pilot-allowlist-heading" className="h3" style={{ margin: 0 }}>2. Пилотный список продавцов</h2>
                <span className="bd" data-testid="pilot-allowlist-mode">
                  Режим: {data.mode === 'allowlist' ? 'по приглашению' : 'открыт'}
                </span>
              </div>
              <form onSubmit={handleAddAllowlist} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <legend className="ov" style={{ marginBottom: 4 }}>Допуск продавца в пилот</legend>
                  <div className="fld">
                    <label htmlFor="allowlist-phone">Номер продавца (+7…)</label>
                    <input
                      ref={addPhoneRef}
                      id="allowlist-phone"
                      className={`inp${addPhoneError ? ' er' : ''}`}
                      type="tel"
                      inputMode="tel"
                      placeholder="+7 700 123 45 67"
                      value={addPhone}
                      onChange={(event) => {
                        setAddPhone(event.target.value);
                        if (addPhoneError) setAddPhoneError('');
                      }}
                      disabled={allowlistBusy}
                      aria-invalid={addPhoneError ? true : undefined}
                      aria-describedby={allowlistPhoneDescribedBy}
                    />
                    <p id="allowlist-phone-hint" className="hint">Доступ открывается только для указанного номера.</p>
                    {addPhoneError && (
                      <p id="allowlist-phone-error" className="emsg" role="alert" data-testid="allowlist-phone-error">
                        <span className="ic i-alert" aria-hidden="true" />
                        {addPhoneError}
                      </p>
                    )}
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
                      aria-describedby="allowlist-note-hint"
                    />
                    <p id="allowlist-note-hint" className="hint">Видно только операторам (например, рынок или название точки).</p>
                  </div>
                </fieldset>
                {allowlistError && (
                  <div className="banner err" role="alert" data-testid="allowlist-form-error" style={{ padding: '10px 12px', borderRadius: 10 }}>
                    <p className="c" style={{ color: 'var(--ink)', margin: 0 }}>{allowlistError}</p>
                  </div>
                )}
                <button
                  type="submit"
                  className="btn btn-o lg w"
                  disabled={allowlistBusy}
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

            <section className="card" aria-labelledby="pilot-audit-heading" style={{ padding: 14, borderRadius: 12, gap: 8 }}>
              <h2 id="pilot-audit-heading" className="h3" style={{ margin: 0 }}>3. Последние ручные выдачи</h2>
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
