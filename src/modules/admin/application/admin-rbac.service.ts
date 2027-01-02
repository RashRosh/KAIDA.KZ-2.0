import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { digestSessionToken } from '../../identity/crypto/session-token';
import { InvalidPhoneError, normalizeKzPhone } from '../../identity/phone/normalize-phone';
import { systemIdentityClock, type IdentityClock } from '../../identity/time/identity-clock';
import { parseOperatorPhones } from '../../moderation/config/operator-access.config';
import {
  ADMIN_ACTION_HEADER,
  ADMIN_ACTION_HEADER_VALUE,
  isAdminRbacStrict,
  maskAdminPhone,
  readStepUpMaxAgeSeconds,
  type AdminRbacEnv,
} from '../config/admin-rbac.config';
import {
  AdminRbacError,
  type AdminRolesPayload,
  type AdminRoleView,
  type AdminSession,
} from '../contracts/admin-rbac.contract';
import {
  findActiveOwner,
  findAdminRoleByUserId,
  findSessionWithUserByDigest,
  findUserById,
  findUserByPhoneE164,
  insertAdminAuditLog,
  insertOwnerRole,
  isUserPhoneVerified,
  listAdminAuditRows,
  listAdminRoleRows,
  lockAdminRoles,
  revokeSuperuserRole,
  upsertSuperuserRole,
} from '../infrastructure/admin-rbac.repository';

export interface AdminRbacDependencies {
  database?: Database;
  clock?: IdentityClock;
  env?: AdminRbacEnv;
}

export function effectiveSessionVerifiedAt(sessionCreatedAt: Date, stepUpVerifiedAt: Date | null): Date {
  if (!stepUpVerifiedAt) return sessionCreatedAt;
  return stepUpVerifiedAt.getTime() > sessionCreatedAt.getTime() ? stepUpVerifiedAt : sessionCreatedAt;
}

export function evaluateStepUpFreshness(
  sessionCreatedAt: Date,
  stepUpVerifiedAt: Date | null,
  now: Date,
  stepUpMaxAgeSeconds: number,
): { effectiveVerifiedAt: Date; stepUpFresh: boolean; stepUpExpiresAt: Date } {
  const effectiveVerifiedAt = effectiveSessionVerifiedAt(sessionCreatedAt, stepUpVerifiedAt);
  const expiresMs = effectiveVerifiedAt.getTime() + stepUpMaxAgeSeconds * 1000;
  return {
    effectiveVerifiedAt,
    stepUpFresh: now.getTime() <= expiresMs,
    stepUpExpiresAt: new Date(expiresMs),
  };
}

export function hasAdminActionCsrfHeader(request: Pick<Request, 'headers'>): boolean {
  return request.headers.get(ADMIN_ACTION_HEADER)?.trim() === ADMIN_ACTION_HEADER_VALUE;
}

/**
 * Per-request server-side RBAC resolution bound to users.id.
 * - Active DB admin_roles row (revoked_at IS NULL) -> 'owner' or 'superuser'.
 * - Revoked DB admin_roles row (revoked_at IS NOT NULL) -> immediately denies access (overrides OPERATOR_PHONES).
 * - Legacy OPERATOR_PHONES (only when ADMIN_RBAC_STRICT !== '1' and no revoked DB row) -> strictly 'superuser', NEVER 'owner'.
 */
export async function resolveAdminSession(
  sessionToken: string | undefined,
  deps: AdminRbacDependencies = {},
): Promise<AdminSession | null> {
  if (!sessionToken) return null;
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? systemIdentityClock)();
  const env = deps.env ?? process.env;

  const session = await findSessionWithUserByDigest(db, digestSessionToken(sessionToken), now);
  if (!session) return null;

  const dbRole = await findAdminRoleByUserId(db, session.user.id);
  let resolved: { role: 'owner' | 'superuser'; source: 'db' | 'legacy_env' } | null = null;

  if (dbRole) {
    if (dbRole.revokedAt !== null) {
      return null;
    }
    resolved = { role: dbRole.role, source: 'db' };
  } else if (!isAdminRbacStrict(env)) {
    const legacyPhones = parseOperatorPhones(env.OPERATOR_PHONES);
    if (legacyPhones.has(session.user.phoneE164)) {
      resolved = { role: 'superuser', source: 'legacy_env' };
    }
  }

  if (!resolved) return null;

  const stepUpMaxAgeSeconds = readStepUpMaxAgeSeconds(env);
  const stepUp = evaluateStepUpFreshness(session.createdAt, session.stepUpVerifiedAt, now, stepUpMaxAgeSeconds);

  return {
    user: session.user,
    sessionId: session.sessionId,
    role: resolved.role,
    source: resolved.source,
    sessionCreatedAt: session.createdAt,
    stepUpVerifiedAt: session.stepUpVerifiedAt,
    effectiveVerifiedAt: stepUp.effectiveVerifiedAt,
    stepUpFresh: stepUp.stepUpFresh,
    stepUpExpiresAt: stepUp.stepUpExpiresAt,
    stepUpMaxAgeSeconds,
  };
}

export async function recordDeniedPrivilegeChange(
  actorUserId: string,
  details: { targetUserId?: string | null; targetRole?: 'owner' | 'superuser' | null; reason?: string | null } = {},
  deps: AdminRbacDependencies = {},
): Promise<void> {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? systemIdentityClock)();
  await insertAdminAuditLog(db, {
    actorUserId,
    action: 'denied_privilege_change',
    targetUserId: details.targetUserId ?? null,
    targetRole: details.targetRole ?? null,
    reason: details.reason ?? null,
    createdAt: now,
  });
}

export async function assertOwnerStepUp(
  admin: AdminSession,
  options: { actionLabel?: string } = {},
  deps: AdminRbacDependencies = {},
): Promise<void> {
  if (admin.role !== 'owner') {
    await recordDeniedPrivilegeChange(
      admin.user.id,
      { reason: options.actionLabel ?? 'privilege_change_forbidden' },
      deps,
    ).catch(() => undefined);
    throw new AdminRbacError('FORBIDDEN', 403, 'Только владелец может управлять ролями.');
  }
  if (!admin.stepUpFresh) {
    throw new AdminRbacError(
      'STEP_UP_REQUIRED',
      403,
      'Подтвердите вход заново (последняя проверка старше 10 минут).',
    );
  }
}

export async function listAdminRolesAndAudit(
  admin: AdminSession,
  deps: AdminRbacDependencies = {},
): Promise<AdminRolesPayload> {
  if (admin.role !== 'owner') {
    await recordDeniedPrivilegeChange(
      admin.user.id,
      { reason: 'list_roles_forbidden' },
      deps,
    ).catch(() => undefined);
    throw new AdminRbacError('FORBIDDEN', 403, 'Только владелец может просматривать роли и журнал.');
  }
  const db = deps.database ?? getDatabase();
  const [roleRows, auditRows] = await Promise.all([
    listAdminRoleRows(db),
    listAdminAuditRows(db, 50),
  ]);

  return {
    roles: roleRows.map((row) => ({
      userId: row.userId,
      maskedPhone: maskAdminPhone(row.phoneE164),
      role: row.role,
      active: row.revokedAt === null,
      grantedAt: row.grantedAt.toISOString(),
      grantedByMaskedPhone: row.grantedByPhoneE164 ? maskAdminPhone(row.grantedByPhoneE164) : null,
      revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
      revokedByMaskedPhone: row.revokedByPhoneE164 ? maskAdminPhone(row.revokedByPhoneE164) : null,
    })),
    audit: auditRows.map((row) => ({
      id: row.id,
      action: row.action,
      actorMaskedPhone: row.actorPhoneE164 ? maskAdminPhone(row.actorPhoneE164) : null,
      targetMaskedPhone: row.targetPhoneE164 ? maskAdminPhone(row.targetPhoneE164) : null,
      targetRole: row.targetRole,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function grantSuperuser(
  admin: AdminSession,
  input: { phone: string; reason?: string | null },
  deps: AdminRbacDependencies = {},
): Promise<AdminRoleView> {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? systemIdentityClock)();

  if (admin.role !== 'owner') {
    await recordDeniedPrivilegeChange(admin.user.id, { targetRole: 'superuser', reason: 'grant_superuser_forbidden' }, deps).catch(() => undefined);
    throw new AdminRbacError('FORBIDDEN', 403, 'Только владелец может назначать суперпользователей.');
  }
  if (!admin.stepUpFresh) {
    throw new AdminRbacError('STEP_UP_REQUIRED', 403, 'Подтвердите вход заново.');
  }

  let phoneE164: string;
  try {
    phoneE164 = normalizeKzPhone(input.phone);
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      throw new AdminRbacError('INVALID_PHONE', 400, 'Введите корректный казахстанский номер телефона (+7…).');
    }
    throw error;
  }

  const txResult = await db.transaction(async (tx): Promise<{ role: AdminRoleView } | { denied: AdminRbacError }> => {
    await lockAdminRoles(tx);
    const targetUser = await findUserByPhoneE164(tx, phoneE164);
    if (!targetUser) {
      throw new AdminRbacError(
        'TARGET_USER_NOT_FOUND',
        404,
        'Пользователь с таким номером ещё не подтверждал вход в ASTAP.',
      );
    }

    const verified = await isUserPhoneVerified(tx, targetUser);
    if (!verified) {
      throw new AdminRbacError(
        'TARGET_NOT_VERIFIED',
        409,
        'Пользователь ещё не подтвердил номер телефона через OTP.',
      );
    }

    const existing = await findAdminRoleByUserId(tx, targetUser.id);
    if (existing?.role === 'owner') {
      await insertAdminAuditLog(tx, {
        actorUserId: admin.user.id,
        action: 'denied_privilege_change',
        targetUserId: targetUser.id,
        targetRole: 'owner',
        reason: 'cannot_modify_owner',
        createdAt: now,
      });
      return {
        denied: new AdminRbacError('CANNOT_MODIFY_OWNER', 409, 'Нельзя изменить роль владельца.'),
      };
    }

    await upsertSuperuserRole(tx, {
      targetUserId: targetUser.id,
      actorUserId: admin.user.id,
      now,
    });
    await insertAdminAuditLog(tx, {
      actorUserId: admin.user.id,
      action: 'grant_superuser',
      targetUserId: targetUser.id,
      targetRole: 'superuser',
      reason: input.reason ?? null,
      createdAt: now,
    });

    return {
      role: {
        userId: targetUser.id,
        maskedPhone: maskAdminPhone(targetUser.phoneE164),
        role: 'superuser',
        active: true,
        grantedAt: now.toISOString(),
        grantedByMaskedPhone: maskAdminPhone(admin.user.phoneE164),
        revokedAt: null,
        revokedByMaskedPhone: null,
      },
    };
  });

  if ('denied' in txResult) {
    throw txResult.denied;
  }
  return txResult.role;
}

export async function revokeSuperuser(
  admin: AdminSession,
  input: { userId?: string; phone?: string; reason?: string | null },
  deps: AdminRbacDependencies = {},
): Promise<AdminRoleView> {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? systemIdentityClock)();

  if (admin.role !== 'owner') {
    await recordDeniedPrivilegeChange(
      admin.user.id,
      { targetUserId: input.userId ?? null, targetRole: 'superuser', reason: 'revoke_superuser_forbidden' },
      deps,
    ).catch(() => undefined);
    throw new AdminRbacError('FORBIDDEN', 403, 'Только владелец может отзывать роли.');
  }
  if (!admin.stepUpFresh) {
    throw new AdminRbacError('STEP_UP_REQUIRED', 403, 'Подтвердите вход заново.');
  }

  let normalizedPhone: string | null = null;
  if (input.phone) {
    try {
      normalizedPhone = normalizeKzPhone(input.phone);
    } catch (error) {
      if (error instanceof InvalidPhoneError) {
        throw new AdminRbacError('INVALID_PHONE', 400, 'Введите корректный казахстанский номер телефона (+7…).');
      }
      throw error;
    }
  }

  const txResult = await db.transaction(async (tx): Promise<{ role: AdminRoleView } | { denied: AdminRbacError }> => {
    await lockAdminRoles(tx);
    const targetUser = input.userId
      ? await findUserById(tx, input.userId)
      : normalizedPhone
        ? await findUserByPhoneE164(tx, normalizedPhone)
        : null;

    if (!targetUser) {
      throw new AdminRbacError('TARGET_USER_NOT_FOUND', 404, 'Пользователь не найден.');
    }

    const existing = await findAdminRoleByUserId(tx, targetUser.id);
    if (existing?.role === 'owner') {
      await insertAdminAuditLog(tx, {
        actorUserId: admin.user.id,
        action: 'denied_privilege_change',
        targetUserId: targetUser.id,
        targetRole: 'owner',
        reason: 'cannot_revoke_owner',
        createdAt: now,
      });
      return {
        denied: new AdminRbacError('CANNOT_MODIFY_OWNER', 409, 'Нельзя отозвать роль владельца через API.'),
      };
    }

    await revokeSuperuserRole(tx, {
      targetUserId: targetUser.id,
      actorUserId: admin.user.id,
      now,
    });
    await insertAdminAuditLog(tx, {
      actorUserId: admin.user.id,
      action: 'revoke_superuser',
      targetUserId: targetUser.id,
      targetRole: 'superuser',
      reason: input.reason ?? null,
      createdAt: now,
    });

    return {
      role: {
        userId: targetUser.id,
        maskedPhone: maskAdminPhone(targetUser.phoneE164),
        role: 'superuser',
        active: false,
        grantedAt: (existing?.grantedAt ?? now).toISOString(),
        grantedByMaskedPhone: null,
        revokedAt: now.toISOString(),
        revokedByMaskedPhone: maskAdminPhone(admin.user.phoneE164),
      },
    };
  });

  if ('denied' in txResult) {
    throw txResult.denied;
  }
  return txResult.role;
}

export async function setAdminTestMode(
  admin: AdminSession,
  enabled: boolean,
  deps: AdminRbacDependencies = {},
): Promise<{ testModeActive: boolean }> {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? systemIdentityClock)();
  await insertAdminAuditLog(db, {
    actorUserId: admin.user.id,
    action: enabled ? 'test_mode_enable' : 'test_mode_disable',
    targetUserId: admin.user.id,
    targetRole: admin.role,
    reason: null,
    createdAt: now,
  });
  return { testModeActive: enabled };
}

export async function bootstrapAdminOwner(
  rawPhone: string,
  deps: AdminRbacDependencies & { reason?: string | null } = {},
): Promise<{ userId: string; maskedPhone: string; role: 'owner'; grantedAt: string }> {
  const db = deps.database ?? getDatabase();
  const now = (deps.clock ?? systemIdentityClock)();

  let phoneE164: string;
  try {
    phoneE164 = normalizeKzPhone(rawPhone);
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      throw new AdminRbacError('INVALID_PHONE', 400, 'Phone must be a valid Kazakhstan E.164 number (+7XXXXXXXXXX).');
    }
    throw error;
  }

  return db.transaction(async (tx) => {
    await lockAdminRoles(tx);
    const activeOwner = await findActiveOwner(tx);
    if (activeOwner) {
      throw new AdminRbacError(
        'OWNER_ALREADY_EXISTS',
        409,
        'An active OWNER already exists. Bootstrap fails closed to preserve single-owner invariant.',
      );
    }

    const user = await findUserByPhoneE164(tx, phoneE164);
    if (!user) {
      throw new AdminRbacError(
        'TARGET_USER_NOT_FOUND',
        404,
        'No existing user found for the provided phone. The owner must sign in via OTP first.',
      );
    }

    const verified = await isUserPhoneVerified(tx, user);
    if (!verified) {
      throw new AdminRbacError(
        'USER_NOT_VERIFIED',
        409,
        'The target user has no verified OTP login or session. Complete OTP login first.',
      );
    }

    const existingRole = await findAdminRoleByUserId(tx, user.id);
    if (existingRole) {
      throw new AdminRbacError(
        'OWNER_ALREADY_EXISTS',
        409,
        'Target user already has an admin_roles row; refuse to overwrite existing role state.',
      );
    }

    await insertOwnerRole(tx, { targetUserId: user.id, now });
    await insertAdminAuditLog(tx, {
      actorUserId: user.id,
      action: 'bootstrap_owner',
      targetUserId: user.id,
      targetRole: 'owner',
      reason: deps.reason ?? 'cli_bootstrap_owner',
      createdAt: now,
    });

    return {
      userId: user.id,
      maskedPhone: maskAdminPhone(user.phoneE164),
      role: 'owner' as const,
      grantedAt: now.toISOString(),
    };
  });
}
