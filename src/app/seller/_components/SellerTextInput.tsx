'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import type { SellerTextInputResponse } from '../../../modules/seller-text-input/contracts/seller-text-input.contract';
import type { SellerView } from '../../../modules/sellers/contracts/seller.contract';
import { Bar, Ic, LoginRequired, Phone } from '../_kaida/ui';
import frame from '../_kaida/seller-screen.module.css';
import { clientRequestId } from '../../_components/client-request-id';
import styles from './text-input.module.css';

const REVIEW_STORAGE_PREFIX = 'kaida:text-input-review:';
// The text and chosen point survive errors, point creation and a reload of this tab; they never leave the browser.
const TEXT_STORAGE_KEY = 'kaida:text-input-text';
const POINT_STORAGE_KEY = 'kaida:text-input-point';
// seller-ai-text-real-parser §6.2: the client waits longer than the largest server-side parser timeout (180 s).
const CLIENT_WAIT_MS = 200_000;

type SubmitError = 'timeout' | 'busy' | 'failed' | 'conflict' | 'network' | 'pointNotFound';
type SellerState = { kind: 'loading' } | { kind: 'anonymous' } | { kind: 'error' } | { kind: 'ready'; seller: SellerView | null };

export function storeTextInputReview(result: SellerTextInputResponse) {
  try {
    sessionStorage.setItem(`${REVIEW_STORAGE_PREFIX}${result.inputId}`, JSON.stringify({ rawText: result.rawText }));
  } catch {
    // The review also works from the server record; only the original text is missing then.
  }
}

function errorOf(code: string): SubmitError | 'pointRequired' {
  if (code === 'TEXT_INPUT_TIMEOUT') return 'timeout';
  if (code === 'TEXT_INPUT_BUSY') return 'busy';
  if (code === 'TEXT_INPUT_REQUEST_CONFLICT') return 'conflict';
  if (code === 'TEXT_INPUT_POINT_REQUIRED' || code === 'SELLER_REQUIRED') return 'pointRequired';
  if (code === 'TEXT_INPUT_POINT_NOT_FOUND') return 'pointNotFound';
  return 'failed';
}

const ERROR_KEYS: Record<SubmitError, MessageKey> = {
  timeout: 'textInput.errorTimeout',
  busy: 'textInput.errorBusy',
  failed: 'textInput.errorFailed',
  conflict: 'textInput.errorConflict',
  network: 'textInput.error',
  pointNotFound: 'textInput.pointNotFound',
};

function readStoredText(): string {
  try {
    return sessionStorage.getItem(TEXT_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function storeText(value: string) {
  try {
    if (value) sessionStorage.setItem(TEXT_STORAGE_KEY, value);
    else sessionStorage.removeItem(TEXT_STORAGE_KEY);
  } catch {
    // Without storage the text still stays on this screen.
  }
}

function readStoredPoint(): string | null {
  try {
    return sessionStorage.getItem(POINT_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function storePoint(id: string | null) {
  try {
    if (id) sessionStorage.setItem(POINT_STORAGE_KEY, id);
    else sessionStorage.removeItem(POINT_STORAGE_KEY);
  } catch {
    // Without storage the point still stays on this screen.
  }
}

export function SellerTextInputScreen() {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const requestedPoint = useSearchParams().get('point');
  const [text, setText] = useState('');
  const [seller, setSeller] = useState<SellerState>({ kind: 'loading' });
  const [pointId, setPointId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openingReview, openReview] = useTransition();
  const [error, setError] = useState<SubmitError | null>(null);
  const [pointRequired, setPointRequired] = useState(false);
  const composer = useRef<HTMLElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // One id per submitted text and point: a retry reuses it, so the server never creates the same drafts twice.
  const requestId = useRef<string | null>(null);

  useLayoutEffect(() => {
    // Capture text typed or filled into the SSR-rendered textarea before React hydrated (e.g. while SellerI18nProvider
    // loaded its lazy dictionary chunk), before the first state update calls updateTextarea and resets it to ''.
    const preHydrated = textareaRef.current?.value ?? '';
    if (preHydrated) {
      storeText(preHydrated);
      queueMicrotask(() => setText((current) => current || preHydrated));
      return;
    }
    const stored = readStoredText();
    if (stored) queueMicrotask(() => setText((current) => current || stored));
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    const screen = composer.current;
    if (!viewport || !screen) return;

    function resizeToVisibleViewport() {
      if (!viewport || !screen) return;
      const atNormalScale = viewport.scale === 1;
      const inset = atNormalScale ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
      screen.style.setProperty('--visible-height', atNormalScale ? `${viewport.height}px` : '100dvh');
      screen.style.setProperty('--keyboard-inset', `${inset}px`);
    }

    resizeToVisibleViewport();
    viewport.addEventListener('resize', resizeToVisibleViewport);
    viewport.addEventListener('scroll', resizeToVisibleViewport);
    return () => {
      viewport.removeEventListener('resize', resizeToVisibleViewport);
      viewport.removeEventListener('scroll', resizeToVisibleViewport);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(`/api/seller/me?locale=${locale}`, { cache: 'no-store' });
        if (!alive) return;
        if (response.status === 401) { setSeller({ kind: 'anonymous' }); return; }
        if (!response.ok) throw new Error('seller');
        const data = await response.json() as { seller: SellerView | null };
        if (!alive) return;
        const locations = data.seller?.locations ?? [];
        setSeller({ kind: 'ready', seller: data.seller });
        // The point the Seller came from is the target; never another one silently. One point is the target itself.
        if (requestedPoint) {
          if (locations.some((location) => location.id === requestedPoint)) {
            setPointId(requestedPoint);
            storePoint(requestedPoint);
          } else {
            setError('pointNotFound');
          }
        } else if (locations.length === 1) {
          setPointId(locations[0]!.id);
          storePoint(locations[0]!.id);
        } else {
          const savedPoint = readStoredPoint();
          if (savedPoint && locations.some((location) => location.id === savedPoint)) {
            setPointId(savedPoint);
          }
        }
      } catch {
        if (alive) setSeller({ kind: 'error' });
      }
    })();
    return () => { alive = false; };
  }, [locale, requestedPoint]);

  const locations = seller.kind === 'ready' ? seller.seller?.locations ?? [] : [];
  const noPoint = seller.kind === 'ready' && locations.length === 0;
  const target = locations.find((location) => location.id === pointId) ?? null;
  const locked = busy || openingReview;

  function edit(value: string) {
    setText(value);
    storeText(value);
    requestId.current = null;
  }

  function choosePoint(id: string) {
    const next = id || null;
    setPointId(next);
    storePoint(next);
    requestId.current = null;
    if (error === 'pointNotFound') setError(null);
  }

  async function submit() {
    if (locked || text.trim() === '' || !target) return;
    if (error === 'conflict') requestId.current = null;
    requestId.current ??= clientRequestId();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/seller/text-input', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, requestId: requestId.current, locationId: target.id }),
        signal: AbortSignal.timeout(CLIENT_WAIT_MS),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        const kind = errorOf(body?.error?.code ?? 'TEXT_INPUT_FAILED');
        if (kind === 'pointRequired') setPointRequired(true);
        else setError(kind);
        return;
      }
      const result = await response.json() as SellerTextInputResponse;
      storeTextInputReview(result);
      storeText('');
      openReview(() => router.push(`/seller/text-input/review?input=${result.inputId}`));
    } catch {
      setError('network');
    } finally {
      setBusy(false);
    }
  }

  if (seller.kind === 'anonymous') {
    return <Phone><Bar title={t('textInput.title')} onBack={() => router.push('/seller')} /><LoginRequired /></Phone>;
  }

  const missingPoint = noPoint || pointRequired;
  const canRetry = error !== null && error !== 'pointNotFound';
  return (
    <Phone>
      <Bar title={t('textInput.title')} onBack={() => router.push('/seller')} />
      <main ref={composer} className={`body ${frame.list} ${styles.composer}`}>
        {missingPoint ? (
          <div className={`banner soft ${frame.confirmCard}`} role="status" data-testid="text-input-point-required">
            <p className={`ts ${frame.sourceTitle}`}>{t('textInput.pointRequiredTitle')}</p>
            <p className={frame.cap}>{t('textInput.pointRequiredText')}</p>
            <Link className={`btn btn-p sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href="/seller/points?return=text-input" data-testid="text-input-create-point">
              <Ic name="plus" className="sm" />{t('textInput.createPoint')}
            </Link>
          </div>
        ) : seller.kind === 'ready' && (
          <div className={`card ${frame.confirmCard}`} data-testid="text-input-target">
            {locations.length > 1 ? (
              <div className="fld">
                <label htmlFor="seller-text-input-point">{t('textInput.target')}</label>
                <select id="seller-text-input-point" className="inp" value={pointId ?? ''} onChange={(event) => choosePoint(event.target.value)} disabled={locked}>
                  <option value="">{t('textInput.choosePoint')}</option>
                  {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </div>
            ) : <p className={styles.pointLabel}>{t('textInput.target')}</p>}
            {target && (
              <p className="t" data-testid="text-input-target-name"><b className={styles.emphasis}>{target.name}</b> · {target.addressText}</p>
            )}
          </div>
        )}
        <div className="fld">
          <label htmlFor="seller-text-input">{t('textInput.label')}</label>
          <p id="seller-text-input-example" className="hint" data-testid="text-input-example" style={{ margin: 0 }}>
            {t('textInput.example')}
          </p>
          <div className={styles.fieldSizer} data-text={text}>
            <textarea
              ref={textareaRef}
              id="seller-text-input"
              className={`inp ${styles.field}`}
              rows={6}
              value={text}
              onChange={(event) => edit(event.target.value)}
              disabled={locked}
              placeholder={t('textInput.placeholder')}
              aria-describedby="seller-text-input-example seller-text-input-hint"
            />
          </div>
          <p id="seller-text-input-hint" className="hint" style={{ margin: 0 }}>{t('textInput.hint')}</p>
        </div>
        <p className={busy ? styles.progress : 'vh'} role="status" data-testid="text-input-progress">
          {busy ? t('textInput.sending') : ''}
        </p>
        {error && (
          <div className={`${frame.notice} ${frame.noticeErr} ${styles.error}`} role="alert" data-testid="text-input-error">
            <p className="c" style={{ color: 'var(--ink)' }}>{t(ERROR_KEYS[error])}</p>
            {canRetry && (
              <div className={styles.errorActions}>
                <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} data-testid="text-input-retry" onClick={() => void submit()} disabled={locked || text.trim() === '' || !target || missingPoint}>
                  {t('textInput.retry')}
                </button>
                <Link className={`btn btn-g sm ${frame.hoursBtnSm}`} href={target ? `/seller?new=1&at=${target.id}` : '/seller?new=1'}>{t('source.manual')}</Link>
              </div>
            )}
          </div>
        )}
        {!locked && !canRetry && (
          <button type="button" className="btn btn-p lg w" onClick={() => void submit()} disabled={text.trim() === '' || !target || missingPoint}>
            {t('textInput.submit')}
          </button>
        )}
      </main>
    </Phone>
  );
}
