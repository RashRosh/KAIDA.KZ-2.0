import { SESSION_COOKIE_NAME } from '../../identity/session/session-cookie';
import { ADMIN_TEST_MODE_COOKIE_NAME } from '../config/admin-rbac.config';
import type { AdminSession } from '../contracts/admin-rbac.contract';
import { resolveAdminSession, type AdminRbacDependencies } from './admin-rbac.service';

export interface CookieValueReader {
  get(name: string): { value: string } | undefined;
}

export interface AdminTestModeResolution {
  active: boolean;
  admin: AdminSession | null;
}

export function parseCookieFromHeader(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      const rawVal = trimmed.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/**
 * Resolves admin TEST MODE from session + HttpOnly astap_admin_test_mode=1 cookie.
 * Always re-validates against DB admin_roles on EVERY request when the cookie is present.
 * Fails closed (active=false) on missing cookie, invalid session, revoked role, or DB error.
 */
export async function resolveAdminTestModeFromTokens(
  sessionToken: string | undefined,
  testModeCookieValue: string | undefined,
  deps: AdminRbacDependencies = {},
): Promise<AdminTestModeResolution> {
  if (testModeCookieValue !== '1' || !sessionToken) {
    return { active: false, admin: null };
  }
  try {
    const admin = await resolveAdminSession(sessionToken, deps);
    if (!admin) {
      return { active: false, admin: null };
    }
    return { active: true, admin };
  } catch {
    return { active: false, admin: null };
  }
}

export async function resolveAdminTestModeFromCookies(
  cookieStore: CookieValueReader,
  deps: AdminRbacDependencies = {},
): Promise<AdminTestModeResolution> {
  return resolveAdminTestModeFromTokens(
    cookieStore.get(SESSION_COOKIE_NAME)?.value,
    cookieStore.get(ADMIN_TEST_MODE_COOKIE_NAME)?.value,
    deps,
  );
}

export async function resolveAdminTestModeFromRequest(
  request: Request,
  deps: AdminRbacDependencies = {},
): Promise<AdminTestModeResolution> {
  const cookieHeader = request.headers.get('cookie');
  return resolveAdminTestModeFromTokens(
    parseCookieFromHeader(cookieHeader, SESSION_COOKIE_NAME),
    parseCookieFromHeader(cookieHeader, ADMIN_TEST_MODE_COOKIE_NAME),
    deps,
  );
}

export function testModeCacheHeaders(testModeActive: boolean): Record<string, string> {
  return testModeActive
    ? { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
    : { 'Cache-Control': 'no-store' };
}
