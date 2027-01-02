'use client';

import { clearTestModeClientCaches } from './test-mode-cache';

export type TestModeAuthStatus = 'authorized' | 'revoked' | 'unknown';
export type TestModeInvalidationReason = 'session_change' | 'exit' | 'revoked' | 'revalidation_failed';
export type TestModeRevalidationOutcome = 'active' | 'revoked' | 'network_error';
export type TestModeInvalidationListener = (reason: TestModeInvalidationReason, generation: number) => void;

const SESSION_CHANGE_EVENT_NAME = 'kaida-session-change';
const DEFAULT_REVALIDATION_TIMEOUT_MS = 5_000;
const DEFAULT_FOREGROUND_INTERVAL_MS = 2_500;

let testModeGeneration = 0;
let authStatus: TestModeAuthStatus = 'unknown';
const invalidationListeners = new Set<TestModeInvalidationListener>();

export function getTestModeGeneration(): number {
  return testModeGeneration;
}

export function getTestModeAuthStatus(): TestModeAuthStatus {
  return authStatus;
}

export function isTestModeAuthorized(): boolean {
  return authStatus === 'authorized';
}

export function markTestModeAuthorized(): void {
  authStatus = 'authorized';
}

export function subscribeTestModeInvalidation(listener: TestModeInvalidationListener): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

export function invalidateTestModeSession(reason: TestModeInvalidationReason): number {
  testModeGeneration += 1;
  authStatus = reason === 'revalidation_failed' ? 'unknown' : 'revoked';
  clearTestModeClientCaches();
  const currentGeneration = testModeGeneration;
  for (const listener of Array.from(invalidationListeners)) {
    try {
      listener(reason, currentGeneration);
    } catch {
      // One subscriber error must never prevent other consumers from clearing test-mode state.
    }
  }
  return currentGeneration;
}

// Test-only helper for deterministic unit test isolation.
export function resetTestModeGuardForTests(): void {
  testModeGeneration = 0;
  authStatus = 'unknown';
  invalidationListeners.clear();
}

export async function revalidateTestModeAccess(options?: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<TestModeRevalidationOutcome> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_REVALIDATION_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn('/api/operator/me', {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      invalidateTestModeSession('revoked');
      return 'revoked';
    }
    const payload = (await response.json()) as { testModeActive?: boolean } | null;
    if (payload?.testModeActive === true) {
      authStatus = 'authorized';
      return 'active';
    }
    invalidateTestModeSession('revoked');
    return 'revoked';
  } catch {
    // Fail closed on network failure, timeout, or malformed JSON response.
    invalidateTestModeSession('revalidation_failed');
    return 'network_error';
  } finally {
    clearTimeout(timer);
  }
}

export interface ForegroundRevalidationOptions {
  onRevoked: () => void;
  onNetworkFailure: () => void;
  onActive?: () => void;
  intervalMs?: number;
  shouldSkip?: () => boolean;
  watchSession?: (changed: (revalidate: boolean) => void) => () => void;
  fetchImpl?: typeof fetch;
}

export function startForegroundTestModeRevalidation(options: ForegroundRevalidationOptions): () => void {
  const intervalMs = options.intervalMs ?? DEFAULT_FOREGROUND_INTERVAL_MS;
  let stopped = false;
  let inFlight = false;

  const runCheck = async () => {
    if (stopped || inFlight) return;
    if (options.shouldSkip?.()) return;
    inFlight = true;
    try {
      const outcome = await revalidateTestModeAccess({ fetchImpl: options.fetchImpl });
      if (stopped || options.shouldSkip?.()) return;
      if (outcome === 'active') {
        options.onActive?.();
      } else if (outcome === 'revoked') {
        options.onRevoked();
      } else {
        options.onNetworkFailure();
      }
    } finally {
      inFlight = false;
    }
  };

  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void runCheck();
    }
  }, intervalMs);

  const onPageShow = () => {
    void runCheck();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void runCheck();
    }
  };
  const onFocus = () => {
    if (document.visibilityState === 'visible') {
      void runCheck();
    }
  };

  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('focus', onFocus);

  let offSession: (() => void) | undefined;
  if (options.watchSession) {
    offSession = options.watchSession((revalidate) => {
      if (revalidate) void runCheck();
    });
  } else {
    const onLocalSession = (event: Event) => {
      const detail = (event as CustomEvent<{ revalidate?: boolean }>).detail;
      if (detail?.revalidate !== false) void runCheck();
    };
    window.addEventListener(SESSION_CHANGE_EVENT_NAME, onLocalSession);
    offSession = () => window.removeEventListener(SESSION_CHANGE_EVENT_NAME, onLocalSession);
  }

  return () => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('focus', onFocus);
    offSession?.();
  };
}
