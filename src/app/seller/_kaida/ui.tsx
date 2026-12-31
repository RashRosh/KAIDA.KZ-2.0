'use client';

import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { KaidaIcon } from '../../_components/KaidaIcon';
import { SellerIcon, type SellerIconName } from './SellerIcon';
import { InputMethodCards, useSellerNav } from './SellerNavContext';
import frame from './seller-screen.module.css';

// Legacy shared runtime building blocks. Visual authority: docs/product/DESIGN_BASELINE.md.
// Individual surfaces migrate through scoped slices; existing defaults preserve unmigrated screens.

// Motion page · «out: 200 ms · ease-in»: React removes a closed sheet or toast at once, so an inert copy stays in its
// place for the exit animation (.leaving in kaida-app.css). Works for every caller, whatever closes the element.
const LEAVE_MS = 200;
function useLeaveAnimation(ref: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = ref.current;
    const parent = node?.parentElement;
    return () => {
      if (!node || !parent?.isConnected) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const ghost = node.cloneNode(true) as HTMLElement;
      ghost.classList.add('leaving');
      ghost.removeAttribute('id');
      ghost.removeAttribute('role');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.setAttribute('inert', '');
      parent.insertBefore(ghost, node.nextSibling);
      ghost.scrollTop = node.scrollTop;
      window.setTimeout(() => ghost.remove(), LEAVE_MS);
    };
  }, [ref]);
}

// Motion page · «Ошибка поля … Повторяется при каждой новой попытке отправить»: call at the start of a submit attempt;
// messages already on screen shake again, new ones shake as they appear.
export function shakeErrors() {
  for (const element of document.querySelectorAll<HTMLElement>('.kaida .emsg, .kaida .banner.err')) {
    element.style.animation = 'none';
    void element.offsetWidth;
    element.style.animation = '';
  }
}

export function Ic({ name, className = '', style }: { name: string; className?: string; style?: React.CSSProperties }) {
  return <span className={`ic i-${name}${className ? ` ${className}` : ''}`} style={style} aria-hidden="true" />;
}

export type PhoneLayout = 'narrow' | 'wide' | 'split';

// The phone: the whole screen of a seller or buyer page.
// Single-task screens (such as login) keep the default 'narrow' (480px) column; wide/split expand on desktop (>=1024px).
export function Phone({
  children,
  layout = 'narrow',
  className,
  ...rest
}: {
  children?: React.ReactNode;
  layout?: PhoneLayout;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'className' | 'children'>) {
  const classes = [
    'kaida',
    'kaida-app',
    'motion',
    layout !== 'narrow' ? `kaida-layout-${layout}` : '',
    className ?? '',
  ].filter(Boolean).join(' ');
  return (
    <div className={classes} data-layout={layout} {...rest}>
      <div className="ph">{children}</div>
    </div>
  );
}

function useIsDesktopSplit(): boolean {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return desktop;
}

// Desktop (>=1024px) 2-column split primitive (§38): 480-560px main column + 320-380px sticky side column,
// centered within 960-1080px, collapsing cleanly to 1 column below 1024px.
export function DesktopSplit({
  main,
  side,
  sideLabel,
  sticky = true,
  desktopOnlySide = false,
  className,
  mainClassName,
  sideClassName,
}: {
  main: React.ReactNode;
  side?: React.ReactNode;
  sideLabel?: string;
  sticky?: boolean;
  desktopOnlySide?: boolean;
  className?: string;
  mainClassName?: string;
  sideClassName?: string;
}) {
  const isDesktop = useIsDesktopSplit();
  const showSide = Boolean(side) && (!desktopOnlySide || isDesktop);
  if (!showSide) {
    return (
      <div className={mainClassName ? `kaida-desktop-main ${mainClassName}` : 'kaida-desktop-main'}>
        {main}
      </div>
    );
  }
  return (
    <div className={className ? `kaida-desktop-split ${className}` : 'kaida-desktop-split'}>
      <div className={mainClassName ? `kaida-desktop-main ${mainClassName}` : 'kaida-desktop-main'}>
        {main}
      </div>
      <aside
        aria-label={sideLabel}
        className={[
          'kaida-desktop-side',
          sticky ? 'kaida-desktop-side-sticky' : '',
          sideClassName ?? '',
        ].filter(Boolean).join(' ')}
      >
        {side}
      </aside>
    </div>
  );
}

// PROJECT_RULES.md §18.4 «Язык» (PO, 2026-09-29): no language switch in the top bar; it lives in «Ещё».
// UI-37-01: default back aria-label follows active UI locale via useI18n instead of hardcoded Russian.
export function Bar({ title, onBack, backLabel, backDisabled = false, className, children }: {
  title: string;
  onBack?: () => void;
  backLabel?: string;
  backDisabled?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const resolvedBackLabel = backLabel ?? t('outcome.back');
  return (
    <header className={className ? `bar ${className}` : 'bar'}>
      {onBack && (
        <button type="button" className={`ib${backDisabled ? ' dis' : ''}`} aria-label={resolvedBackLabel} onClick={onBack} disabled={backDisabled} style={backDisabled ? { color: 'var(--ink3)' } : undefined}>
          <KaidaIcon name="arrow-left" size={24} />
        </button>
      )}
      <h1 className="bar-t" style={{ margin: 0 }}>{title}</h1>
      {children}
    </header>
  );
}

export type NavSection = 'showcase' | 'prices' | 'points' | 'more';

function NavAddSheet({ onClose }: { onClose: () => void }) {
  const { t } = useSellerI18n();
  const { methods, selectAddMethod } = useSellerNav();
  return (
    <Sheet title={t('source.addTitle')} onClose={onClose} closeLabel={t('showcase.closeNotice')}>
      <div className={frame.sourceList}>
        <InputMethodCards
          methods={methods}
          onSelect={selectAddMethod}
          testIds={{
            manual: 'source-manual-input',
            batch: 'source-batch-input',
            text: 'source-text-input',
            voice: 'source-voice-input',
            photo: 'source-photo-input',
          }}
        />
      </div>
    </Sheet>
  );
}

export function Nav({ active, onAdd }: { active: NavSection; onAdd?: () => void }) {
  const { t } = useI18n();
  const { methods, addOpen, setAddOpen, interceptNav, requestAddProduct } = useSellerNav();
  const canChooseMethod = methods.length > 1;
  const leading: { key: NavSection; href: string; icon: SellerIconName; label: string }[] = [
    { key: 'showcase', href: '/seller', icon: 'grid', label: t('cabinet.showcase') },
    { key: 'prices', href: '/seller/price-list', icon: 'price-list', label: t('cabinet.prices') },
  ];
  const trailing: { key: NavSection; href: string; icon: SellerIconName; label: string }[] = [
    { key: 'points', href: '/seller/points', icon: 'storefront', label: t('cabinet.points') },
    { key: 'more', href: '/seller/more', icon: 'more', label: t('cabinet.more') },
  ];

  function handleNavClick(event: MouseEvent<HTMLAnchorElement>, item: { key: NavSection; href: string }) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (active === item.key) return;
    if (interceptNav({ kind: 'href', href: item.href })) {
      event.preventDefault();
    }
  }

  function handleAddClick() {
    if (onAdd) {
      if (interceptNav({ kind: 'add' })) return;
      onAdd();
      return;
    }
    requestAddProduct();
  }

  const renderLink = (item: { key: NavSection; href: string; icon: SellerIconName; label: string }) => (
    <Link
      key={item.key}
      href={item.href}
      className={active === item.key ? 'on' : undefined}
      aria-current={active === item.key ? 'page' : undefined}
      onClick={(event) => handleNavClick(event, item)}
    >
      <span data-part="nav-pill"><SellerIcon name={item.icon} /></span>
      <span data-part="nav-label">{item.label}</span>
    </Link>
  );

  return (
    <>
      <nav className="nav" aria-label={t('cabinet.nav')}>
        {leading.map(renderLink)}
        <button
          type="button"
          data-testid="nav-add-product"
          data-part="nav-add"
          aria-haspopup={canChooseMethod ? 'dialog' : undefined}
          aria-expanded={canChooseMethod && addOpen ? true : undefined}
          onClick={handleAddClick}
        >
          <span data-part="nav-add-pill"><SellerIcon name="plus" size={22} /></span>
          <span data-part="nav-label">{t('cabinet.add')}</span>
        </button>
        {trailing.map(renderLink)}
      </nav>
      {addOpen && canChooseMethod && <NavAddSheet onClose={() => setAddOpen(false)} />}
    </>
  );
}

// Motion page · «авто через 4 с»: callers hide a toast after TOAST_MS.
export const TOAST_MS = 4000;
// actuality-words (R4): only a toast with «Отменить» stays longer — 8 s.
export const UNDO_TOAST_MS = 8000;

// actuality-words: a toast may carry one action (44 px, R3); `warn` swaps the check for an alert icon.
export function Toast({ children, bottom, action, tone = 'ok' }: {
  children: React.ReactNode;
  bottom?: number;
  action?: { label: string; onClick: () => void };
  tone?: 'ok' | 'warn';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLeaveAnimation(ref);
  return (
    <div ref={ref} className="toast" role="status" style={bottom ? { bottom } : undefined}>
      <Ic name={tone === 'warn' ? 'alert' : 'check'} style={{ color: tone === 'warn' ? '#ffc56b' : '#7ee29a' }} /><span style={{ flex: 1 }}>{children}</span>
      {action && <button type="button" className="btn btn-g" style={{ height: 44, minHeight: 44, padding: '0 10px' }} onClick={action.onClick}>{action.label}</button>}
    </div>
  );
}

// seller-card-point-link: just a pencil on a trading point of the Seller — opens that point for editing. The touch
// area is 44 × 44, the row loses only the width of the icon.
export function PointEditLabel({ label, focusKey, onClick, disabled, style }: { label: string; focusKey: string; onClick: () => void; disabled?: boolean; style?: React.CSSProperties }) {
  return (
    <button type="button" className="ib" data-point-edit-focus={focusKey} style={{ width: 44, height: 44, margin: '-10px -10px -10px -4px', flex: 'none', color: 'var(--primary-text)', ...style }} aria-label={label} title={label} disabled={disabled}
      onClick={(event) => { event.preventDefault(); event.stopPropagation(); onClick(); }}>
      <Ic name="pencil" className="sm" />
    </button>
  );
}

export function focusPointEditLabel(focusKey: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[data-point-edit-focus]')]
    .find((item) => item.dataset.pointEditFocus === focusKey);
  button?.focus();
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary';

// Scrim + bottom sheet (kaida .scrim/.sheet); focus moves in, stays in, and returns to the opener on close.
export function Sheet({ title, hideTitle = false, onClose, role = 'dialog', closeButton = true, closeLabel, children, describedBy }: {
  title: string;
  hideTitle?: boolean;
  onClose: () => void;
  role?: 'dialog' | 'alertdialog';
  closeButton?: boolean;
  closeLabel?: string;
  children: React.ReactNode;
  describedBy?: string;
}) {
  const { t } = useI18n();
  const resolvedCloseLabel = closeLabel ?? t('auth.close');
  const ids = useId();
  const ref = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  useLeaveAnimation(ref);
  useLeaveAnimation(scrimRef);
  useLayoutEffect(() => {
    const sheet = ref.current;
    const viewport = window.visualViewport;
    const parent = sheet?.offsetParent;
    if (!sheet || !viewport || !parent) return;
    const fit = () => {
      const bounds = parent.getBoundingClientRect();
      const bottom = Math.max(0, bounds.bottom - viewport.offsetTop - viewport.height);
      const available = bounds.bottom - bottom - Math.max(bounds.top, viewport.offsetTop);
      const cap = Math.max(220, Math.floor(viewport.height - 16));
      sheet.style.setProperty('--sheet-height', `${Math.min(cap, available)}px`);
      sheet.style.setProperty('--sheet-bottom', `${bottom}px`);
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
  }, []);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const sheet = ref.current;
    (sheet?.querySelector<HTMLElement>('[data-autofocus]') ?? sheet?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCloseRef.current(); return; }
      if (event.key !== 'Tab' || !sheet) return;
      const items = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.getClientRects().length);
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); previous?.focus(); };
  }, []);
  return (
    <>
      <div ref={scrimRef} className="scrim" onClick={onClose} />
      <div ref={ref} className="sheet" role={role} aria-modal="true" aria-label={hideTitle ? title : undefined} aria-labelledby={hideTitle ? undefined : `${ids}-t`} aria-describedby={describedBy}>
        {hideTitle ? (
          <div className="sheet-h" style={{ display: 'grid', gridTemplateColumns: '48px 1fr 48px', alignItems: 'center', marginTop: -8, marginBottom: -4 }}>
            <div className="grab" style={{ gridColumn: 2, justifySelf: 'center', margin: 0 }} />
            {closeButton && <button type="button" className="ib" style={{ gridColumn: 3, justifySelf: 'end', marginRight: -8 }} aria-label={resolvedCloseLabel} onClick={onClose}><Ic name="close" /></button>}
          </div>
        ) : (
          <>
            <div className="grab" />
            {closeButton ? (
              <div className="sheet-h" style={{ display: 'flex', alignItems: 'center' }}>
                <h2 className="h3" id={`${ids}-t`} style={{ flex: 1 }}>{title}</h2>
                <button type="button" className="ib" aria-label={resolvedCloseLabel} onClick={onClose}><Ic name="close" /></button>
              </div>
            ) : (
              <h2 className="h3" id={`${ids}-t`}>{title}</h2>
            )}
          </>
        )}
        {children}
      </div>
    </>
  );
}

// kaida checkbox (.cb) with a real input laid over it: the same box for a finger, keyboard and screen readers.
export function Check({ checked, onChange, label, disabled, indeterminate }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  indeterminate?: boolean;
}) {
  return (
    <span style={{ position: 'relative', display: 'inline-flex', flex: 'none' }}>
      <span className={`cb${checked || indeterminate ? ' on' : ''}`} aria-hidden="true" style={indeterminate ? { background: 'var(--surface)', color: 'var(--primary)' } : undefined}>
        {checked && !indeterminate && <Ic name="check" />}
        {indeterminate && <span style={{ width: 10, height: 2, background: 'var(--primary)', borderRadius: 1 }} />}
      </span>
      <input type="checkbox" className="cbx" aria-label={label} checked={checked} disabled={disabled}
        ref={(element) => { if (element) element.indeterminate = Boolean(indeterminate); }}
        onChange={(event) => onChange(event.target.checked)} />
    </span>
  );
}

export function Radio({ on }: { on: boolean }) {
  return <span className={`rd${on ? ' on' : ''}`} aria-hidden="true" />;
}

export function ErrorLine({ id, children }: { id?: string; children: React.ReactNode }) {
  return <div className="emsg" id={id}><Ic name="alert" />{children}</div>;
}

// No-photo fallback: the translucent KAIDA sign (mockup comment 045a8fb4).
export function Thumb({ photoUrl, size = 56, radius = 6 }: { photoUrl?: string | null; size?: number; radius?: number }) {
  return (
    <div className={`img${photoUrl ? '' : ' fb'}`} style={{ width: size, height: size, borderRadius: radius }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- owner-only photo route */}
      {photoUrl ? <img src={photoUrl} alt="" /> : <Ic name="logo" />}
    </div>
  );
}

// Signed-out seller page (no frame in the mockup): the empty-state composition of AI-S01 with the sign-in action.
export function LoginRequired() {
  const { t } = useI18n();
  // actuality-reminders: the reminder link survives sign-in; see the login page.
  const [loginHref, setLoginHref] = useState('/login');
  useEffect(() => {
    const here = `${window.location.pathname}${window.location.search}`;
    if (here !== '/seller?actuality=1') return;
    const timer = window.setTimeout(() => setLoginHref(`/login?next=${encodeURIComponent(here)}`), 0);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <main className="body" style={{ justifyContent: 'center', gap: 20, padding: '24px 20px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, textAlign: 'center' }}>
        <h2 className="h1">{t('seller.loginRequired')}</h2>
        <p className="t c2">{t('seller.loginHelp')}</p>
      </div>
      <Link className="btn btn-p lg w" href={loginHref}>{t('auth.signIn')}</Link>
    </main>
  );
}

// AI-S01 · Offline + Error: the error banner with «Повторить».
export function LoadError({ title, text, onRetry }: { title: string; text?: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="banner err" role="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 10 }}>
      <Ic name="alert" className="dn" />
      <div style={{ flex: 1 }}><div className="ts">{title}</div><p className="c c2">{text ?? t('cabinet.unchanged')}</p></div>
      <button type="button" className="btn btn-o sm" onClick={onRetry}><Ic name="refresh" className="sm" />{t('cabinet.retry')}</button>
    </div>
  );
}

// AI-S01 · Loading: skeleton card rows of the same shape.
export function SkeletonRows({ rows = 3 }: { rows?: number }) {
  const { t } = useI18n();
  const widths = [[80, 50, 38], [70, 45, 32], [76, 40, 36]];
  return (
    <>
      <span className="vh" role="status">{t('cabinet.loading')}</span>
      {Array.from({ length: rows }, (_, index) => {
        const [a, b, c] = widths[index % widths.length]!;
        return (
          <div key={index} className="card" style={{ flexDirection: 'row', gap: 12 }} aria-hidden="true">
            <div className="sk" style={{ width: 64, height: 64, borderRadius: 6 }} />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="sk" style={{ height: 14, width: `${a}%` }} />
              <div className="sk" style={{ height: 14, width: `${b}%` }} />
              <div className="sk" style={{ height: 22, width: `${c}%` }} />
            </div>
          </div>
        );
      })}
    </>
  );
}
