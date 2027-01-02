'use client';

import {
  FormEvent,
  MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { normalizeKzPhone } from '@/modules/identity/phone/normalize-phone';
import type { OtpChannel, OtpChannelsCapabilities, OtpDeliveryReceipt } from '@/modules/identity/delivery/otp-delivery';
import type { BuyerKey } from '@/i18n/keys';
import { announceSessionChange } from './session-change';
import { clearTestModeClientCaches } from './test-mode-cache';
import { useI18n } from '@/i18n/I18nProvider';

type User = { id: string; phone: string };
type SupportHint = { handle: string; url: string };
type ErrorPayload = { error?: { code?: string; message?: string; retryAfterSeconds?: number; preservesCurrentCode?: boolean } };
type RequestSuccess = {
  challenge: { id: string; expiresAt: string };
  delivery: OtpDeliveryReceipt;
  retryAfterSeconds: number;
  support?: SupportHint;
};
type VerifySuccess = { user: User };

export type AuthDeliveryChannel = 'telegram' | 'sms' | 'test';

type AuthModalProps = {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: User) => void;
  description?: string;
  deliveryChannel?: AuthDeliveryChannel;
};

export const AUTH_PHONE_DRAFT_STORAGE_KEY = 'kaida:auth-phone-draft';

type AuthTranslator = (key: BuyerKey) => string;

function getTabStops(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'))
    .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled')
      && !element.closest('[inert]') && element.getClientRects().length > 0
      && getComputedStyle(element).visibility === 'visible');
}

// Live display grouping only; normalizeKzPhone already strips spaces/()/- server-side.
// Never duplicates +7 when pasting a full +7 or 8 number into a field that already starts with +7.
export function formatKzPhoneInput(raw: string): string {
  const trimmed = raw.trim();
  const plusIndex = trimmed.lastIndexOf('+');
  const candidate = plusIndex > 0 ? trimmed.slice(plusIndex) : trimmed;
  const digits = candidate.replace(/\D/g, '');
  if (!digits) return '';

  let rest: string;
  const isAlreadyFormattedPlusExtraDigit = /^\+7 \d{3} \d{3} \d{2} \d{3}$/.test(candidate);
  if (
    digits.length >= 12
    && !isAlreadyFormattedPlusExtraDigit
    && /^\+7\s*[78]/.test(candidate)
  ) {
    const tail = digits.slice(1);
    rest = (tail.startsWith('7') || tail.startsWith('8') ? tail.slice(1) : tail).slice(0, 10);
  } else if (digits.length === 10 && !candidate.startsWith('+') && !digits.startsWith('8')) {
    rest = digits;
  } else if (digits.startsWith('8') || digits.startsWith('7')) {
    rest = digits.slice(1, 11);
  } else {
    rest = digits.slice(0, 10);
  }

  const groups = [rest.slice(0, 3), rest.slice(3, 6), rest.slice(6, 8), rest.slice(8, 10)].filter(Boolean);
  return groups.length ? `+7 ${groups.join(' ')}` : '+7';
}

export type PhoneValidationResult =
  | { ok: true; normalized: string }
  | { ok: false; kind: 'empty' | 'incomplete' | 'invalid'; message: string };

export function validateAuthPhone(raw: string, t: AuthTranslator): PhoneValidationResult {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!trimmed || !digits || (trimmed === '+7' && digits === '7')) {
    return { ok: false, kind: 'empty', message: t('auth.phoneEmpty') };
  }
  try {
    return { ok: true, normalized: normalizeKzPhone(trimmed) };
  } catch {
    if (/^[0-9+()\-\s]+$/.test(trimmed)) {
      const nationalDigits = digits.startsWith('7') || digits.startsWith('8') ? digits.slice(1) : digits;
      if (nationalDigits.length < 10) {
        return { ok: false, kind: 'incomplete', message: t('auth.phoneIncomplete') };
      }
    }
    return { ok: false, kind: 'invalid', message: t('error.INVALID_PHONE') };
  }
}

export type OtpValidationResult =
  | { ok: true; code: string }
  | { ok: false; kind: 'empty' | 'incomplete'; message: string };

export function validateAuthOtp(raw: string, t: AuthTranslator): OtpValidationResult {
  const digits = raw.replace(/\D/g, '');
  if (!digits) {
    return { ok: false, kind: 'empty', message: t('auth.otpEmpty') };
  }
  if (digits.length < 6) {
    return { ok: false, kind: 'incomplete', message: t('auth.otpIncomplete') };
  }
  return { ok: true, code: digits.slice(0, 6) };
}

export function resolveAuthDeliveryChannel(explicit?: AuthDeliveryChannel): AuthDeliveryChannel | null {
  if (explicit) return explicit;
  const configured = (
    process.env.NEXT_PUBLIC_OTP_DELIVERY_CHANNEL
    ?? process.env.NEXT_PUBLIC_OTP_DELIVERY_MODE
    ?? ''
  ).trim().toLowerCase();
  if (configured === 'telegram' || configured === 'sms' || configured === 'test') {
    return configured;
  }
  return null;
}

export function getAuthDeliveryChannelNotice(channel: AuthDeliveryChannel | null, t: AuthTranslator): string {
  if (channel === 'telegram') return t('auth.channelTelegram');
  if (channel === 'sms') return t('auth.channelSms');
  if (channel === 'test') return t('auth.channelTest');
  return t('auth.channelDefault');
}

function readPhoneDraft(): string {
  try {
    const saved = window.sessionStorage.getItem(AUTH_PHONE_DRAFT_STORAGE_KEY);
    return saved ? formatKzPhoneInput(saved) : '';
  } catch {
    return '';
  }
}

function writePhoneDraft(value: string) {
  try {
    if (value.trim()) window.sessionStorage.setItem(AUTH_PHONE_DRAFT_STORAGE_KEY, value);
    else window.sessionStorage.removeItem(AUTH_PHONE_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability (private mode / restricted environments).
  }
}

function clearPhoneDraft() {
  try {
    window.sessionStorage.removeItem(AUTH_PHONE_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability.
  }
}

const subscribeToNothing = () => () => {};
const getClientHydrated = () => true;
const getServerHydrated = () => false;

export function AuthModal({ open, onClose, onAuthenticated, description, deliveryChannel }: AuthModalProps) {
  const { t } = useI18n();
  const hydrated = useSyncExternalStore(subscribeToNothing, getClientHydrated, getServerHydrated);
  const active = open && hydrated;
  const [runtimeChannels, setRuntimeChannels] = useState<OtpChannelsCapabilities | null>(null);
  const activeChannel = resolveAuthDeliveryChannel(deliveryChannel ?? runtimeChannels?.primary);
  const hasTelegramFallback = runtimeChannels?.fallback === 'telegram';
  const channelNotice = getAuthDeliveryChannelNotice(activeChannel, t);

  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phone, setPhone] = useState(() => (typeof window === 'undefined' ? '' : readPhoneDraft()));
  const [canonicalPhone, setCanonicalPhone] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [delivery, setDelivery] = useState<OtpDeliveryReceipt | null>(null);
  const [lastRequestedChannel, setLastRequestedChannel] = useState<OtpChannel | undefined>(undefined);
  const [support, setSupport] = useState<SupportHint | null>(null);
  const [code, setCode] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [otpError, setOtpError] = useState('');
  const [deliveryError, setDeliveryError] = useState('');
  const [loading, setLoading] = useState(false);
  const [unusableCode, setUnusableCode] = useState(false);
  const [retryPhone, setRetryPhone] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [sourceRetryAt, setSourceRetryAt] = useState(0);
  const [sourceRemaining, setSourceRemaining] = useState(0);
  const [sourceGuidance, setSourceGuidance] = useState(false);
  const [announcedSourceWait, setAnnouncedSourceWait] = useState(0);

  const operation = useRef(0);
  const pending = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const otpInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const invalidateOperation = useCallback(() => { operation.current++; pending.current = false; }, []);
  let phoneKey = '';
  try { phoneKey = normalizeKzPhone(step === 'otp' ? canonicalPhone : phone); } catch { /* Existing input validation handles this. */ }
  const wait = Math.max(phoneKey === retryPhone ? remaining : 0, sourceRemaining);
  const waitMessage = sourceRemaining > 0
    ? t('auth.sourceRetryWait', { time: `${Math.floor(wait / 60).toString().padStart(2, '0')}:${(wait % 60).toString().padStart(2, '0')}` })
    : t('auth.resendWait', { seconds: wait });

  function recordWait(seconds: number | undefined, requestedPhone: string) {
    if (!Number.isSafeInteger(seconds) || !seconds || seconds < 0) return;
    setRetryPhone(requestedPhone);
    setRetryAt(Date.now() + seconds * 1000);
    setRemaining(seconds);
  }

  useEffect(() => {
    if (!active) { invalidateOperation(); return; }
    let cancelled = false;
    fetch('/api/auth/otp/channels')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: OtpChannelsCapabilities | null) => {
        if (!cancelled && data && (data.primary === 'sms' || data.primary === 'telegram' || data.primary === 'test')) {
          setRuntimeChannels({
            primary: data.primary,
            fallback: data.fallback === 'telegram' ? 'telegram' : null,
          });
        }
      })
      .catch(() => { /* Keep default channel notice when capability check is unavailable. */ });
    return () => {
      cancelled = true;
      invalidateOperation();
    };
  }, [active, invalidateOperation]);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)));
      setSourceRemaining(Math.max(0, Math.ceil((sourceRetryAt - Date.now()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [active, retryAt, sourceRetryAt]);

  const resetAndClose = useCallback(() => {
    operation.current++;
    pending.current = false;
    clearPhoneDraft();
    setUnusableCode(false);
    setStep('phone');
    setPhone('');
    setCanonicalPhone('');
    setChallengeId('');
    setDelivery(null);
    setLastRequestedChannel(undefined);
    setSupport(null);
    setCode('');
    setPhoneError('');
    setOtpError('');
    setDeliveryError('');
    setSourceGuidance(false); setSourceRetryAt(0); setSourceRemaining(0);
    setAnnouncedSourceWait(0);
    setLoading(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!active) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') resetAndClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [active, resetAndClose]);

  useEffect(() => {
    if (!active) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const containFocus = () => {
      const dialog = dialogRef.current;
      if (dialog && !dialog.contains(document.activeElement)) {
        (phoneInputRef.current ?? otpInputRef.current ?? getTabStops(dialog)[0] ?? dialog).focus();
      }
    };
    containFocus();
    document.addEventListener('focusin', containFocus);
    return () => {
      document.removeEventListener('focusin', containFocus);
      const opener = previousFocusRef.current;
      if (opener && opener.isConnected) opener.focus();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    if (step === 'otp') otpInputRef.current?.focus();
    else phoneInputRef.current?.focus();
  }, [active, step]);

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const dialog = event.currentTarget;
    const tabStops = getTabStops(dialog);
    const activeEl = document.activeElement;
    const first = tabStops[0];
    const last = tabStops.at(-1);
    if ((event.shiftKey ? activeEl === first : activeEl === last) || !tabStops.some((element) => element === activeEl)) {
      event.preventDefault();
      ((event.shiftKey ? last : first) ?? dialog).focus();
    }
  }

  function handleBackdrop(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) resetAndClose();
  }

  function handlePhoneChange(nextRaw: string) {
    const formatted = formatKzPhoneInput(nextRaw);
    setPhone(formatted);
    writePhoneDraft(formatted);
    if (phoneError) setPhoneError('');
    if (deliveryError) setDeliveryError('');
  }

  function handlePhonePaste(event: ReactClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text');
    const digits = pasted.replace(/\D/g, '');
    if (digits.length >= 10) {
      event.preventDefault();
      handlePhoneChange(pasted);
    }
  }

  async function requestCode(event?: FormEvent<HTMLFormElement>, requestedChannel?: OtpChannel) {
    event?.preventDefault();
    if (pending.current || wait > 0) return;
    const requestedPhone = step === 'otp' ? canonicalPhone : phone;
    const validation = validateAuthPhone(requestedPhone, t);
    if (!validation.ok) {
      setDeliveryError('');
      setPhoneError(validation.message);
      phoneInputRef.current?.focus();
      return;
    }
    const normalizedPhone = validation.normalized;
    const channelToSend = requestedChannel ?? (step === 'otp' ? lastRequestedChannel : undefined);
    const current = ++operation.current;
    pending.current = true;
    setPhoneError('');
    setOtpError('');
    setDeliveryError('');
    setLoading(true);
    try {
      const response = await fetch('/api/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channelToSend ? { phone: requestedPhone, channel: channelToSend } : { phone: requestedPhone }),
      });
      const data = await response.json() as RequestSuccess & ErrorPayload;
      if (current !== operation.current) return;
      if (!response.ok) {
        if (data.error?.code === 'OTP_SOURCE_THROTTLED') {
          const seconds = data.error.retryAfterSeconds;
          if (Number.isSafeInteger(seconds) && seconds! > 0) {
            setSourceRetryAt(Date.now() + seconds! * 1000); setSourceRemaining(seconds!);
            setAnnouncedSourceWait(seconds!);
          }
          setSourceGuidance(true); setDeliveryError(t('error.OTP_SOURCE_THROTTLED')); return;
        }
        if (data.error?.code === 'AUTH_UNAVAILABLE' && data.error.preservesCurrentCode) {
          setAnnouncedSourceWait(0);
          setSourceGuidance(true); setDeliveryError(t('error.sourceUnavailable')); return;
        }
        if (data.error?.code === 'OTP_REQUEST_THROTTLED' || data.error?.code === 'OTP_RATE_LIMITED') {
          recordWait(data.error.retryAfterSeconds, normalizedPhone);
          setDeliveryError(t(data.error.code === 'OTP_RATE_LIMITED' ? 'error.OTP_RATE_LIMITED' : 'error.OTP_REQUEST_THROTTLED'));
          return;
        }
        if (data.error?.code === 'SMS_DAILY_CAP_REACHED' || data.error?.code === 'SMS_TOTAL_CAP_REACHED') {
          setDeliveryError(t('error.SMS_DAILY_CAP_REACHED'));
          return;
        }
        if (response.status >= 500 && step === 'otp') {
          setUnusableCode(true); setDelivery(null); setSupport(null); setDeliveryError(t('error.requestCodeUncertain')); return;
        }
        if (data.error?.code === 'INVALID_PHONE') {
          setPhoneError(t('error.INVALID_PHONE'));
          phoneInputRef.current?.focus();
          return;
        }
        const key = data.error?.code === 'AUTH_UNAVAILABLE' ? 'error.AUTH_UNAVAILABLE' : 'error.requestCode';
        setDeliveryError(t(key));
        return;
      }
      setCanonicalPhone(normalizedPhone);
      setChallengeId(data.challenge.id);
      setDelivery(data.delivery);
      setLastRequestedChannel(channelToSend);
      setSupport(data.support ?? null);
      setCode('');
      setUnusableCode(false);
      setSourceGuidance(false); setSourceRetryAt(0); setSourceRemaining(0);
      setAnnouncedSourceWait(0);
      recordWait(data.retryAfterSeconds, normalizedPhone);
      setStep('otp');
    } catch {
      if (current !== operation.current) return;
      if (step === 'otp') { setUnusableCode(true); setDelivery(null); setSupport(null); }
      setDeliveryError(t('error.requestCodeUncertain'));
    } finally {
      if (current === operation.current) { pending.current = false; setLoading(false); }
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || unusableCode) return;
    const validation = validateAuthOtp(code, t);
    if (!validation.ok) {
      setDeliveryError('');
      setOtpError(validation.message);
      otpInputRef.current?.focus();
      return;
    }
    const current = ++operation.current;
    pending.current = true;
    setOtpError('');
    setDeliveryError('');
    setLoading(true);
    try {
      const response = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, code: validation.code }),
      });
      const data = await response.json() as VerifySuccess & ErrorPayload;
      if (current !== operation.current) return;
      if (!response.ok) {
        const terminal = {
          OTP_ATTEMPTS_EXHAUSTED: 'error.OTP_ATTEMPTS_EXHAUSTED', OTP_EXPIRED: 'error.OTP_EXPIRED',
          OTP_NOT_ACTIVE: 'error.OTP_NOT_ACTIVE', INVALID_OTP_CHALLENGE: 'error.INVALID_OTP_CHALLENGE',
        } as const;
        if (data.error?.code && Object.hasOwn(terminal, data.error.code)) {
          setUnusableCode(true);
          setDeliveryError(t(terminal[data.error.code as keyof typeof terminal]));
          return;
        }
        if (data.error?.code === 'INVALID_OTP' || data.error?.code === 'INVALID_AUTH_REQUEST') {
          setOtpError(t(data.error.code === 'INVALID_OTP' ? 'error.INVALID_OTP' : 'error.INVALID_AUTH_REQUEST'));
          otpInputRef.current?.focus();
          return;
        }
        const key = data.error?.code === 'AUTH_UNAVAILABLE' ? 'error.AUTH_UNAVAILABLE' : 'error.signIn';
        setDeliveryError(t(key));
        return;
      }
      clearPhoneDraft();
      clearTestModeClientCaches();
      announceSessionChange();
      onAuthenticated(data.user);
    } catch {
      if (current === operation.current) setDeliveryError(t('error.signIn'));
    } finally {
      if (current === operation.current) { pending.current = false; setLoading(false); }
    }
  }

  function changePhone() {
    operation.current++;
    pending.current = false;
    setUnusableCode(false);
    setStep('phone');
    if (canonicalPhone) {
      const formatted = formatKzPhoneInput(canonicalPhone);
      setPhone(formatted);
      writePhoneDraft(formatted);
    }
    setChallengeId('');
    setDelivery(null);
    setLastRequestedChannel(undefined);
    setSupport(null);
    setCode('');
    setPhoneError('');
    setOtpError('');
    setDeliveryError('');
  }

  if (!active) return null;

  const formattedCanonicalPhone = formatKzPhoneInput(canonicalPhone) || canonicalPhone;
  const phoneDescribedBy = [phoneError ? 'auth-phone-error' : null, 'auth-channel-hint'].filter(Boolean).join(' ');
  const otpDescribedBy = otpError ? 'auth-otp-error' : undefined;

  // buyer-screens-mockup: the sign-in sheet in the mockup's classes (AI-B04 · Auth); flows, texts and ids unchanged.
  // It is portalled to the page body, so it carries its own .kaida frame (kaida-app.css .kaida-portal).
  return createPortal(
    <div className="kaida kaida-portal">
      <div className="portal-col">
        <div className="scrim" data-testid="auth-backdrop" onMouseDown={handleBackdrop} />
        <section ref={dialogRef} className="sheet" role="dialog" aria-modal="true" aria-labelledby="auth-title" aria-describedby="auth-description" tabIndex={-1} onKeyDown={handleDialogKeyDown}>
          <div className="grab" />
          <p className="vh" role="status" aria-live="polite">{sourceGuidance && announcedSourceWait > 0 && !loading
            ? wait === 0 ? t('auth.resendCode') : t('auth.resendWait', { seconds: announcedSourceWait }) : ''}</p>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <h2 className="h3" id="auth-title" style={{ flex: 1 }}>{t('auth.title')}</h2>
            <button type="button" className="ib" onClick={resetAndClose} aria-label={t('auth.close')}><span className="ic i-close" aria-hidden="true" /></button>
          </div>

          {step === 'phone' ? (
            <>
              <p id="auth-description" className="c c2">{description ?? t('auth.defaultDescription')}</p>
              <form onSubmit={requestCode} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="fld">
                  <label htmlFor="auth-phone">{t('auth.phone')}</label>
                  <input
                    ref={phoneInputRef}
                    id="auth-phone"
                    className={`inp${phoneError ? ' er' : ''}`}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(event) => handlePhoneChange(event.target.value)}
                    onPaste={handlePhonePaste}
                    placeholder="+7 700 123 45 67"
                    disabled={loading}
                    aria-invalid={phoneError ? true : undefined}
                    aria-describedby={phoneDescribedBy}
                    autoFocus
                  />
                  {phoneError && (
                    <p id="auth-phone-error" className="emsg" role="alert" data-testid="auth-phone-error">
                      <span className="ic i-alert" aria-hidden="true" />
                      {phoneError}
                    </p>
                  )}
                  <p id="auth-channel-hint" className="hint" data-testid="auth-channel-hint">
                    {channelNotice}
                  </p>
                </div>
                {deliveryError && (
                  <div className="banner err" role="alert" data-testid="auth-delivery-error" style={{ padding: '10px 12px', borderRadius: 10 }}>
                    <p className="c" style={{ color: 'var(--ink)', margin: 0 }}>{deliveryError}</p>
                  </div>
                )}
                {wait > 0 && <p className="c c2" style={{ fontVariantNumeric: 'tabular-nums' }} {...(sourceRemaining > 0 ? { 'aria-live': 'off' as const } : { role: 'status' })}>{waitMessage}</p>}
                <button type="submit" className="btn btn-p lg w" disabled={loading || wait > 0}>{loading ? t('auth.gettingCode') : t('auth.getCode')}</button>
                {hasTelegramFallback && (
                  <button
                    type="button"
                    className="btn btn-g w"
                    data-testid="auth-fallback-telegram"
                    onClick={() => void requestCode(undefined, 'telegram')}
                    disabled={loading || wait > 0}
                    style={{ minHeight: 44 }}
                  >
                    {t('auth.getCodeTelegram')}
                  </button>
                )}
                <p className="c c2" data-testid="auth-consent" style={{ lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                  {t('auth.consentPrefix')}
                  <a
                    href="/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="auth-consent-terms"
                    style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}
                  >
                    {t('auth.consentTerms')}
                  </a>
                  {t('auth.consentAnd')}
                  <a
                    href="/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="auth-consent-privacy"
                    style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}
                  >
                    {t('auth.consentPrivacy')}
                  </a>
                  {t('auth.consentSuffix')}
                </p>
              </form>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <p id="auth-description" className="c c2 num" style={{ margin: 0 }}>{t('auth.codeFor', { phone: formattedCanonicalPhone })}</p>
                <button
                  type="button"
                  className="btn btn-g"
                  onClick={changePhone}
                  disabled={loading}
                  data-testid="auth-change-phone-inline"
                  aria-label={t('auth.changePhone')}
                  style={{ minHeight: 44, paddingInline: 8 }}
                >
                  {t('auth.changeShort')}
                </button>
              </div>
              {delivery?.mode === 'test' && (
                <div className="banner info" role="status" style={{ padding: '10px 12px', borderRadius: 12, gap: 2 }}>
                  <span className="c">{t('auth.testMode')}</span>
                  {delivery.code && <strong className="ts" style={{ fontVariantNumeric: 'tabular-nums' }}>{t('auth.testCode', { code: delivery.code })}</strong>}
                </div>
              )}
              {delivery?.mode === 'sms' && delivery.status === 'sent' && (
                <div className="banner info" role="status" data-testid="auth-sms-sent" style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 4, overflowWrap: 'anywhere' }}>
                  <span className="c">{t('auth.smsSent')}</span>
                </div>
              )}
              {delivery?.mode === 'telegram' && delivery.status === 'sent' && (
                <div className="banner info" role="status" data-testid="auth-telegram-sent" style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 8, overflowWrap: 'anywhere' }}>
                  <span className="c">{t('auth.tgSent', { bot: `@${delivery.botUsername}` })}</span>
                  <a
                    className="btn btn-o w"
                    href={`https://t.me/${delivery.botUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="auth-telegram-open"
                    style={{ minHeight: 44 }}
                  >
                    {t('auth.tgOpen')}
                  </a>
                </div>
              )}
              {delivery?.mode === 'telegram' && delivery.status === 'link_required' && (
                <div className="banner info" role="status" data-testid="auth-telegram-link" style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 8, overflowWrap: 'anywhere' }}>
                  <span className="c" style={{ lineHeight: 1.45 }}>{t('auth.tgSteps')}</span>
                  <a
                    className="btn btn-o lg w"
                    href={delivery.botUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="auth-telegram-bot-link"
                    style={{ minHeight: 48 }}
                  >
                    {t('auth.tgOpenBot')}
                  </a>
                  {support && (
                    <a
                      className="c c2"
                      href={support.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="auth-telegram-support"
                      style={{ textDecoration: 'underline', textUnderlineOffset: 3, alignSelf: 'flex-start', paddingBlock: 4 }}
                    >
                      {t('auth.tgSupport', { handle: support.handle })}
                    </a>
                  )}
                </div>
              )}
              <form onSubmit={verifyCode} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="fld">
                  <label htmlFor="auth-otp">{t('auth.otp')}</label>
                  <input
                    ref={otpInputRef}
                    id="auth-otp"
                    className={`inp otp${otpError ? ' er' : ''}`}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    pattern="[0-9]{6}"
                    value={code}
                    onChange={(event) => {
                      setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                      if (otpError) setOtpError('');
                    }}
                    placeholder="000000"
                    disabled={loading || unusableCode}
                    aria-invalid={otpError ? true : undefined}
                    aria-describedby={otpDescribedBy}
                    autoFocus
                  />
                  {otpError && (
                    <p id="auth-otp-error" className="emsg" role="alert" data-testid="auth-otp-error">
                      <span className="ic i-alert" aria-hidden="true" />
                      {otpError}
                    </p>
                  )}
                </div>
                {deliveryError && (
                  <div className="banner err" role="alert" data-testid="auth-delivery-error" style={{ padding: '10px 12px', borderRadius: 10, gap: 6 }}>
                    <p className="c" style={{ color: 'var(--ink)', margin: 0 }}>{deliveryError}</p>
                    {!delivery && <p className="c c2" style={{ margin: 0 }}>{t('auth.deliveryUnavailableHint')}</p>}
                  </div>
                )}
                {sourceGuidance && !unusableCode && <p className="c c2">{t('auth.existingCodeUsable')}</p>}
                <button type="submit" className="btn btn-p lg w" disabled={loading || unusableCode}>{loading ? t('auth.signingIn') : t('auth.signIn')}</button>
                <p className="c c2" data-testid="auth-delivery-fallback" style={{ margin: 0 }}>
                  {wait > 0 ? t('auth.deliveryFallbackWait') : t('auth.deliveryFallbackReady')}
                </p>
                {wait > 0 && <p className="c c2" style={{ fontVariantNumeric: 'tabular-nums' }} {...(sourceRemaining > 0 ? { 'aria-live': 'off' as const } : { role: 'status' })}>{waitMessage}</p>}
                <button type="button" className="btn btn-g w" data-source-resend="true" onClick={() => void requestCode()} disabled={loading || wait > 0} aria-disabled={loading || wait > 0}>{loading ? t('auth.gettingCode') : t('auth.resendCode')}</button>
                {hasTelegramFallback && delivery?.mode !== 'telegram' && (
                  <button
                    type="button"
                    className="btn btn-g w"
                    data-testid="auth-resend-telegram"
                    onClick={() => void requestCode(undefined, 'telegram')}
                    disabled={loading || wait > 0}
                    style={{ minHeight: 44 }}
                  >
                    {t('auth.getCodeTelegram')}
                  </button>
                )}
                <button type="button" className="btn btn-g w" onClick={changePhone} disabled={loading}>{t('auth.changePhone')}</button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>,
    document.body,
  );
}
