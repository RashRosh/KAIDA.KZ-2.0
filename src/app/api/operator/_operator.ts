import { NextResponse, type NextRequest } from 'next/server';
import {
  assertOwnerStepUp,
  hasAdminActionCsrfHeader,
  resolveAdminSession,
} from '@/modules/admin/application/admin-rbac.service';
import { ADMIN_TEST_MODE_COOKIE_NAME } from '@/modules/admin/config/admin-rbac.config';
import { AdminRbacError, type AdminSession } from '@/modules/admin/contracts/admin-rbac.contract';
import type { CurrentUser } from '@/modules/identity/contracts/auth.contract';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { sameOrigin } from '@/modules/perimeter/same-origin';

export { sameOrigin };
export const noStore = { 'Cache-Control': 'no-store' };
export const privateNoStore = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };

// operator-post-check: every operator endpoint answers a non-operator exactly like a missing route.
export function notFound() {
  return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Не найдено.' } }, { status: 404, headers: noStore });
}

export function forbidden(message = 'FORBIDDEN', code = 'FORBIDDEN') {
  return NextResponse.json({ error: { code, message } }, { status: 403, headers: noStore });
}

export function unavailable() {
  return NextResponse.json({ error: { code: 'OPERATOR_UNAVAILABLE', message: 'Не удалось выполнить действие. Повторите.' } }, { status: 503, headers: noStore });
}

export async function adminOf(request: NextRequest): Promise<AdminSession | null | 'unavailable'> {
  try {
    return await resolveAdminSession(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  } catch {
    console.error('Admin session resolution failed');
    return 'unavailable';
  }
}

export function hasTestModeCookie(request: NextRequest): boolean {
  return request.cookies.get(ADMIN_TEST_MODE_COOKIE_NAME)?.value === '1';
}

export async function requireOwnerStepUp(
  admin: AdminSession,
  request: Request,
  options: { actionLabel?: string } = {},
): Promise<void> {
  if (!sameOrigin(request) || !hasAdminActionCsrfHeader(request)) {
    throw new AdminRbacError('FORBIDDEN', 403, 'FORBIDDEN');
  }
  await assertOwnerStepUp(admin, options);
}

export async function operatorOf(request: NextRequest): Promise<CurrentUser | null | 'unavailable'> {
  const admin = await adminOf(request);
  if (admin === 'unavailable') return 'unavailable';
  return admin ? admin.user : null;
}
