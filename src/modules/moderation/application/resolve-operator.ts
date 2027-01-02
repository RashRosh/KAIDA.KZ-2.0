import type { CurrentUser } from '../../identity/contracts/auth.contract';
import { resolveAdminSession } from '../../admin/application/admin-rbac.service';
import { readOperatorPhones } from '../config/operator-access.config';

export function isOperator(user: CurrentUser | null, phones: ReadonlySet<string> = readOperatorPhones()): user is CurrentUser {
  return user !== null && phones.has(user.phoneE164);
}

// Per-request server-side RBAC resolution bound to users.id (DB admin_roles with legacy OPERATOR_PHONES superuser fallback).
// Returns null for non-admins and immediately for revoked admins (caller answers 404).
export async function resolveOperator(sessionToken: string | undefined): Promise<CurrentUser | null> {
  const admin = await resolveAdminSession(sessionToken);
  return admin ? admin.user : null;
}
