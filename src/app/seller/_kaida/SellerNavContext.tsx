'use client';

import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import { availableSellerInputMethods, safeSellerBack, type SellerInputMethod } from '../_components/input-hub';
import { SellerIcon } from './SellerIcon';
import frame from './seller-screen.module.css';

export type SellerNavFlags = {
  textInputEnabled: boolean;
  voiceInputEnabled: boolean;
  photoInputEnabled: boolean;
};

export type NavTarget =
  | { kind: 'href'; href: string }
  | { kind: 'add' };

export type SellerNavGuard = (target: NavTarget) => boolean;

const DEFAULT_FLAGS: SellerNavFlags = {
  textInputEnabled: false,
  voiceInputEnabled: false,
  photoInputEnabled: false,
};

const POINT_PRODUCTS_PATH = /^\/seller\/points\/([0-9a-f-]+)\/products(?:\?.*)?$/i;

// Builds the creation destination for a selected input method, preserving a safe `back` return path
// when launched from non-showcase seller routes (and `at=<pointId>` on a point's products screen).
export function buildSellerAddHref(method: SellerInputMethod, currentPath: string): string {
  const origin = safeSellerBack(currentPath, '/seller');
  if (method === 'price-list') return '/seller/price-list';

  const pointMatch = origin.match(POINT_PRODUCTS_PATH);
  if (pointMatch) {
    const pointId = pointMatch[1]!;
    const back = encodeURIComponent(origin);
    if (method === 'manual') return `/seller?new=1&at=${pointId}&back=${back}`;
    if (method === 'batch') return `/seller/batch?back=${back}`;
    if (method === 'voice') return `/seller/voice-input?point=${pointId}&back=${back}`;
    if (method === 'photo') return `/seller/photo-input?point=${pointId}&back=${back}`;
    return `/seller/text-input?point=${pointId}`;
  }

  if (origin === '/seller') {
    if (method === 'manual') return '/seller?new=1';
    if (method === 'batch') return '/seller/batch?back=%2Fseller';
    if (method === 'voice') return '/seller/voice-input';
    if (method === 'photo') return '/seller/photo-input';
    return '/seller/text-input';
  }

  const back = encodeURIComponent(origin);
  if (method === 'manual') return `/seller?new=1&back=${back}`;
  if (method === 'batch') return `/seller/batch?back=${back}`;
  if (method === 'voice') return `/seller/voice-input?back=${back}`;
  if (method === 'photo') return `/seller/photo-input?back=${back}`;
  return `/seller/text-input?back=${back}`;
}

export function sellerAddMethodsForFlags(flags: SellerNavFlags): SellerInputMethod[] {
  return availableSellerInputMethods(flags.textInputEnabled, {
    allowBatchCreate: true,
    hasEditableOffers: false,
    voiceInputEnabled: flags.voiceInputEnabled,
    photoInputEnabled: flags.photoInputEnabled,
  });
}

type SellerNavContextValue = {
  flags: SellerNavFlags;
  methods: readonly SellerInputMethod[];
  addOpen: boolean;
  setAddOpen: (open: boolean) => void;
  registerNavGuard: (guard: SellerNavGuard | null) => void;
  interceptNav: (target: NavTarget) => boolean;
  requestAddProduct: (options?: { skipGuard?: boolean }) => void;
  selectAddMethod: (method: SellerInputMethod) => void;
};

const DEFAULT_METHODS = sellerAddMethodsForFlags(DEFAULT_FLAGS);

const DEFAULT_CONTEXT: SellerNavContextValue = {
  flags: DEFAULT_FLAGS,
  methods: DEFAULT_METHODS,
  addOpen: false,
  setAddOpen: () => undefined,
  registerNavGuard: () => undefined,
  interceptNav: () => false,
  requestAddProduct: () => undefined,
  selectAddMethod: () => undefined,
};

const SellerNavContext = createContext<SellerNavContextValue>(DEFAULT_CONTEXT);

export function SellerNavProvider({
  flags,
  children,
}: {
  flags: SellerNavFlags;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [addOpen, setAddOpen] = useState(false);
  const guardRef = useRef<SellerNavGuard | null>(null);

  const { textInputEnabled, voiceInputEnabled, photoInputEnabled } = flags;
  const stableFlags = useMemo<SellerNavFlags>(
    () => ({ textInputEnabled, voiceInputEnabled, photoInputEnabled }),
    [textInputEnabled, voiceInputEnabled, photoInputEnabled],
  );
  const methods = useMemo(
    () => sellerAddMethodsForFlags(stableFlags),
    [stableFlags],
  );

  const resolveCurrentOrigin = useCallback(() => {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const base = pathname || '/seller';
    // Keep only non-overlay search params like `?from=showcase` on point products.
    if (POINT_PRODUCTS_PATH.test(base) && search) {
      return safeSellerBack(`${base}${search}`, '/seller');
    }
    return safeSellerBack(base, '/seller');
  }, [pathname]);

  const registerNavGuard = useCallback((guard: SellerNavGuard | null) => {
    guardRef.current = guard;
  }, []);

  const interceptNav = useCallback((target: NavTarget): boolean => {
    return guardRef.current ? guardRef.current(target) : false;
  }, []);

  const requestAddProduct = useCallback((options?: { skipGuard?: boolean }) => {
    if (!options?.skipGuard && guardRef.current?.({ kind: 'add' })) {
      return;
    }
    if (methods.length > 1) {
      setAddOpen(true);
      return;
    }
    router.push(buildSellerAddHref('manual', resolveCurrentOrigin()), { scroll: false });
  }, [methods, resolveCurrentOrigin, router]);

  const selectAddMethod = useCallback((method: SellerInputMethod) => {
    setAddOpen(false);
    router.push(buildSellerAddHref(method, resolveCurrentOrigin()), { scroll: false });
  }, [resolveCurrentOrigin, router]);

  const value = useMemo<SellerNavContextValue>(() => ({
    flags: stableFlags,
    methods,
    addOpen,
    setAddOpen,
    registerNavGuard,
    interceptNav,
    requestAddProduct,
    selectAddMethod,
  }), [stableFlags, methods, addOpen, registerNavGuard, interceptNav, requestAddProduct, selectAddMethod]);

  return (
    <SellerNavContext.Provider value={value}>
      {children}
    </SellerNavContext.Provider>
  );
}

export function useSellerNav(): SellerNavContextValue {
  return useContext(SellerNavContext);
}

export function InputMethodCards({ methods, onSelect, testIds }: {
  methods: readonly SellerInputMethod[];
  onSelect: (method: SellerInputMethod) => void;
  testIds: Partial<Record<SellerInputMethod, string>>;
}) {
  const { t } = useSellerI18n();
  return methods.map((method, index) => (
    <button key={method} type="button" className={frame.sourceCard} data-testid={testIds[method]}
      data-autofocus={index === 0 ? true : undefined}
      onClick={() => onSelect(method)}>
      <span className={frame.sourceIcon} aria-hidden="true">
        <SellerIcon name={method === 'price-list' ? 'price-list' : method === 'manual' ? 'pencil' : method === 'voice' ? 'mic' : method === 'photo' ? 'camera' : 'list'} size={20} />
      </span>
      <span className={frame.sourceBody}>
        <span className={frame.sourceTitle}>{t(method === 'price-list' ? 'source.priceList' : `source.${method}`)}</span>
        <span className={frame.sourceHint}>{t(method === 'price-list' ? 'source.priceListHint' : `source.${method}Hint`)}</span>
      </span>
      <span className={frame.sourceChevron} aria-hidden="true"><SellerIcon name="right" size={20} /></span>
    </button>
  ));
}
