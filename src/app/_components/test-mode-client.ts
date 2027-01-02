'use client';

import { ADMIN_ACTION_HEADER, ADMIN_ACTION_HEADER_VALUE } from '@/modules/admin/config/admin-rbac.config';
import { announceSessionChange } from './session-change';
import { clearTestModeClientCaches } from './test-mode-cache';
import { invalidateTestModeSession } from './test-mode-guard';

export { clearTestModeClientCaches };

export async function toggleAdminTestMode(enabled: boolean): Promise<{ ok: boolean; testModeActive: boolean }> {
  if (!enabled) {
    // Synchronously invalidate generation, abort in-flight test fetches, and clear caches before network I/O.
    invalidateTestModeSession('exit');
  }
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
  clearTestModeClientCaches();
  announceSessionChange();
  const payload = await response.json().catch(() => null) as { testModeActive?: boolean } | null;
  return { ok: true, testModeActive: Boolean(payload?.testModeActive) };
}
