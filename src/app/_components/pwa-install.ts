// Pure PWA install state machine + lightweight client listener for `beforeinstallprompt` / `appinstalled`.
// Zero offline caching, zero notification permission prompts, zero second service worker.

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export type PwaInstallMode = 'hidden' | 'prompt' | 'ios-instructions';

export interface PwaInstallEnv {
  standalone: boolean;
  installed: boolean;
  hasDeferredPrompt: boolean;
  userAgent: string;
  maxTouchPoints?: number;
}

export function isIosSafariUserAgent(userAgent: string, maxTouchPoints = 0): boolean {
  const isIosDevice = /iPhone|iPad|iPod/i.test(userAgent)
    || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  if (!isIosDevice) return false;
  return /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(userAgent);
}

export function resolvePwaInstallMode(env: PwaInstallEnv): PwaInstallMode {
  if (env.standalone || env.installed) return 'hidden';
  if (env.hasDeferredPrompt) return 'prompt';
  if (isIosSafariUserAgent(env.userAgent, env.maxTouchPoints ?? 0)) return 'ios-instructions';
  return 'hidden';
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone = typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches;
  const navStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return mediaStandalone || navStandalone;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedInSession = false;
let captureRefCount = 0;
let stopWindowListeners: (() => void) | null = null;
const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) listener();
}

function isBeforeInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  return typeof (event as Partial<BeforeInstallPromptEvent>).prompt === 'function';
}

function attachWindowListeners(): () => void {
  if (typeof window === 'undefined') return () => {};

  const onBeforeInstallPrompt = (event: Event) => {
    if (!isBeforeInstallPromptEvent(event)) return;
    event.preventDefault();
    deferredPrompt = event;
    emitChange();
  };

  const onAppInstalled = () => {
    deferredPrompt = null;
    installedInSession = true;
    emitChange();
  };

  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);

  const mediaQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(display-mode: standalone)')
    : null;
  const onDisplayModeChange = () => emitChange();
  mediaQuery?.addEventListener?.('change', onDisplayModeChange);

  return () => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.removeEventListener('appinstalled', onAppInstalled);
    mediaQuery?.removeEventListener?.('change', onDisplayModeChange);
  };
}

export function initPwaInstallCapture(): () => void {
  if (typeof window === 'undefined') return () => {};
  captureRefCount += 1;
  if (captureRefCount === 1) {
    stopWindowListeners = attachWindowListeners();
  }
  return () => {
    captureRefCount = Math.max(0, captureRefCount - 1);
    if (captureRefCount === 0) {
      stopWindowListeners?.();
      stopWindowListeners = null;
    }
  };
}

export function subscribePwaInstall(listener: () => void): () => void {
  listeners.add(listener);
  const releaseCapture = initPwaInstallCapture();
  return () => {
    listeners.delete(listener);
    releaseCapture();
  };
}

export function getPwaInstallMode(): PwaInstallMode {
  if (typeof window === 'undefined') return 'hidden';
  return resolvePwaInstallMode({
    standalone: isStandaloneDisplay(),
    installed: installedInSession,
    hasDeferredPrompt: deferredPrompt !== null,
    userAgent: navigator.userAgent ?? '',
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
  });
}

export function getPwaInstallServerSnapshot(): PwaInstallMode {
  return 'hidden';
}

export async function triggerPwaInstallPrompt(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const promptEvent = deferredPrompt;
  if (!promptEvent) return 'unavailable';
  // A BeforeInstallPromptEvent can be prompted only once per browser spec.
  deferredPrompt = null;
  emitChange();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      installedInSession = true;
      emitChange();
      return 'accepted';
    }
    return 'dismissed';
  } catch {
    return 'dismissed';
  }
}
