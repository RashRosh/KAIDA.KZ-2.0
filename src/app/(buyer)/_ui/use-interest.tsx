'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../../i18n/I18nProvider';
import { interestResponseSchema, interestsResponseSchema } from '../../../modules/interests/contracts/interests.contract';
import { AuthModal } from '../../_components/AuthModal';
import { watchSessionChanges } from '../../_components/session-change';
import styles from './offer.module.css';

// S13 interests + Issue #227 / CJM 24.11 #3 (docs/slices/saved-list-and-tracking-consent):
// Tracking a canonical Product requires explicit confirmation in a dialog before PUT /api/interests/{productId},
// including after guest OTP (never auto-PUT). Cancel/Escape/backdrop leaves interest untouched.
type InterestsState = { kind: 'loading' | 'anonymous' | 'error' } | { kind: 'ready'; productIds: Set<string> };

export function TrackConfirmDialog({
  open,
  productName,
  pending,
  onConfirm,
  onClose,
  portal = true,
}: {
  open: boolean;
  productName: string;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
  portal?: boolean;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const descId = useId();
  const noteId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  // PROJECT_RULES §18.4: focus moves inside once on open, keyboard handler lives for the open session.
  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const focusables = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])') ?? []);
    focusables()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open || (portal && typeof document === 'undefined')) return null;

  const content = (
    <div
      className={styles.confirmBackdrop}
      data-testid="track-confirm-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${descId} ${noteId}`}
        className={styles.confirmDialog}
        data-testid="track-confirm-dialog"
      >
        <h2 id={titleId} className={styles.confirmTitle}>{t('track.confirmTitle')}</h2>
        <p id={descId} className={styles.confirmText}>{t('track.confirmText', { name: productName })}</p>
        <p id={noteId} className={styles.confirmNote}>{t('track.confirmHonestNote')}</p>
        <div className={styles.confirmActions}>
          <button
            type="button"
            className={styles.confirmAccept}
            disabled={pending}
            aria-busy={pending || undefined}
            data-testid="track-confirm-accept"
            onClick={onConfirm}
          >
            {t('track.confirmAccept')}
          </button>
          <button
            type="button"
            className={styles.confirmCancel}
            disabled={pending}
            data-testid="track-confirm-cancel"
            onClick={onClose}
          >
            {t('track.confirmCancel')}
          </button>
        </div>
      </div>
    </div>
  );

  return portal ? createPortal(content, document.body) : content;
}

export function useInterest(productId: string | null, productName = '') {
  const { locale, t } = useI18n();
  const [state, setState] = useState<InterestsState>({ kind: 'loading' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const epoch = useRef(0);

  const load = useCallback(async (): Promise<InterestsState | null> => {
    const ticket = ++epoch.current;
    let next: InterestsState;
    try {
      const response = await fetch(`/api/interests?locale=${locale}`, { cache: 'no-store' });
      if (response.status === 401) next = { kind: 'anonymous' };
      else if (!response.ok) next = { kind: 'error' };
      else {
        const parsed = interestsResponseSchema.parse(await response.json());
        next = { kind: 'ready', productIds: new Set(parsed.interests.map((interest) => interest.product.id)) };
      }
    } catch {
      next = { kind: 'error' };
    }
    if (ticket !== epoch.current) return null;
    setState(next);
    return next;
  }, [locale]);

  useEffect(() => {
    if (!productId) {
      epoch.current++;
      return;
    }
    const lifetime = epoch;
    let active = true;
    let sessionChanging = false;
    const invalidate = (revalidate = true) => {
      epoch.current++;
      setState({ kind: 'loading' });
      setPending(false);
      setAuthOpen(false);
      setConfirmOpen(false);
      setError(false);
      if (active && revalidate) void load();
    };
    const focus = () => invalidate(!sessionChanging);
    const off = watchSessionChanges((revalidate) => {
      sessionChanging = !revalidate;
      invalidate(revalidate);
    });
    window.addEventListener('focus', focus);
    const visibility = () => {
      if (document.visibilityState === 'hidden') {
        epoch.current++;
        setState({ kind: 'loading' });
        setPending(false);
        setAuthOpen(false);
        setConfirmOpen(false);
      } else focus();
    };
    document.addEventListener('visibilitychange', visibility);
    void load();
    return () => {
      active = false;
      lifetime.current++;
      off();
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [load, productId]);

  const closeConfirm = useCallback(() => {
    setConfirmOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }, []);

  async function saveInterest() {
    if (!productId || pending) return;
    const ticket = ++epoch.current;
    setError(false);
    setPending(true);
    try {
      const response = await fetch(`/api/interests/${productId}`, { method: 'PUT', cache: 'no-store' });
      if (ticket !== epoch.current) return;
      if (response.status === 401) {
        setConfirmOpen(false);
        setState({ kind: 'anonymous' });
        return;
      }
      if (!response.ok) throw new Error('Interest unavailable');
      const saved = interestResponseSchema.parse(await response.json());
      if (saved.interest.product.id !== productId) throw new Error('Unexpected interest');
      setState((current) => {
        if (ticket !== epoch.current || current.kind !== 'ready') return current;
        const next = new Set(current.productIds);
        next.add(productId);
        return { kind: 'ready', productIds: next };
      });
      setConfirmOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    } catch {
      if (ticket === epoch.current) {
        setConfirmOpen(false);
        setError(true);
        requestAnimationFrame(() => trigger.current?.focus());
      }
    } finally {
      if (ticket === epoch.current) setPending(false);
    }
  }

  async function toggle(event: React.MouseEvent<HTMLElement>) {
    if (!productId || pending) return;
    trigger.current = event.currentTarget;
    if (state.kind === 'anonymous') {
      setAuthOpen(true);
      return;
    }
    if (state.kind !== 'ready') return;
    const isActive = state.productIds.has(productId);
    if (!isActive) {
      setError(false);
      setConfirmOpen(true);
      return;
    }
    const ticket = ++epoch.current;
    setError(false);
    setPending(true);
    try {
      const response = await fetch(`/api/interests/${productId}`, { method: 'DELETE', cache: 'no-store' });
      if (ticket !== epoch.current) return;
      if (response.status === 401) {
        setState({ kind: 'anonymous' });
        return;
      }
      if (!response.ok) throw new Error('Interest unavailable');
      setState((current) => {
        if (ticket !== epoch.current || current.kind !== 'ready') return current;
        const next = new Set(current.productIds);
        next.delete(productId);
        return { kind: 'ready', productIds: next };
      });
    } catch {
      if (ticket === epoch.current) setError(true);
    } finally {
      if (ticket === epoch.current) setPending(false);
    }
  }

  // Issue #227: after guest OTP, return to the confirmation dialog instead of auto-PUT.
  async function completeAuth() {
    setAuthOpen(false);
    if (!productId) return;
    const loaded = await load();
    if (!loaded || loaded.kind !== 'ready') return;
    if (!loaded.productIds.has(productId)) {
      setConfirmOpen(true);
    } else {
      requestAnimationFrame(() => trigger.current?.focus());
    }
  }

  const available = productId !== null && (state.kind === 'ready' || state.kind === 'anonymous');
  const active = productId !== null && state.kind === 'ready' && state.productIds.has(productId);
  const modal = (
    <>
      {authOpen && (
        <AuthModal
          open
          description={t('auth.interestDescription')}
          onClose={() => { setAuthOpen(false); requestAnimationFrame(() => trigger.current?.focus()); }}
          onAuthenticated={() => { void completeAuth(); }}
        />
      )}
      <TrackConfirmDialog
        open={confirmOpen}
        productName={productName}
        pending={pending}
        onConfirm={() => { void saveInterest(); }}
        onClose={closeConfirm}
      />
    </>
  );

  return { available, active, pending, error, toggle, modal };
}
