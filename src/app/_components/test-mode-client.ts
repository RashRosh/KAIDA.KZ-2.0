'use client';

import { ADMIN_ACTION_HEADER, ADMIN_ACTION_HEADER_VALUE } from '@/modules/admin/config/admin-rbac.config';
import { clearLastSearchState } from '@/modules/search/last-search-state';

// Keep key in sync with src/app/(buyer)/nearby/NearbyFeed.tsx without pulling client component code.
const NEARBY_SESSION_CACHE_KEY = 'kaida:nearby-session-cache';

export function clearTestModeClientCaches(): void {
  clearLastSearchState();
  try {
    window.sessionStorage.removeItem(NEARBY_SESSION_CACHE_KEY);
  } catch {
    // sessionStorage is optional.
  }
}

export async function toggleAdminTestMode(enabled: boolean): Promise<{ ok: boolean; testModeActive: boolean }> {
  const response = await fetch('/api/operator/test-mode', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [ADMIN_ACTION_HEADER]: ADMIN_ACTION_HEADER_VALUE,
    },
    body: JSON.stringify({ enabled }),
    cache: 'no-store',
  });
  if (!response.ok) {
    return { ok: false, testModeActive: !enabled };
  }
  if (!enabled) {
    clearTestModeClientCaches();
  }
  const payload = await response.json().catch(() => null) as { testModeActive?: boolean } | null;
  return { ok: true, testModeActive: Boolean(payload?.testModeActive) };
}
