import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { authOtpChallenges } from '../../identity/db/auth-otp-challenges.table';
import { authSessions } from '../../identity/db/auth-sessions.table';
import { users } from '../../identity/db/users.table';
import type { CurrentUser } from '../../identity/contracts/auth.contract';
import { adminRoleAuditLog, adminRoles, type AdminAuditAction, type AdminRole } from '../db/admin-roles.table';

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'execute'>;

export interface SessionWithUserRow {
  sessionId: string;
  user: CurrentUser;
  createdAt: Date;
  stepUpVerifiedAt: Date | null;
}

export interface AdminRoleRecord {
  userId: string;
  role: AdminRole;
  grantedByUserId: string | null;
  grantedAt: Date;
  revokedAt: Date | null;
  revokedByUserId: string | null;
}

export async function findSessionWithUserByDigest(
  db: Db,
  tokenDigest: string,
  now: Date,
): Promise<SessionWithUserRow | null> {
  const [row] = await db
    .select({
      sessionId: authSessions.id,
      userId: users.id,
      phoneE164: users.phoneE164,
      createdAt: authSessions.createdAt,
      stepUpVerifiedAt: authSessions.stepUpVerifiedAt,
    })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(and(eq(authSessions.tokenDigest, tokenDigest), gt(authSessions.expiresAt, now)))
    .limit(1);

  if (!row) return null;
  return {
    sessionId: row.sessionId,
    user: { id: row.userId, phoneE164: row.phoneE164 },
    createdAt: row.createdAt,
    stepUpVerifiedAt: row.stepUpVerifiedAt,
  };
}

export async function findAdminRoleByUserId(db: Db, userId: string): Promise<AdminRoleRecord | null> {
  const [row] = await db
    .select({
      userId: adminRoles.userId,
      role: adminRoles.role,
      grantedByUserId: adminRoles.grantedByUserId,
      grantedAt: adminRoles.grantedAt,
      revokedAt: adminRoles.revokedAt,
      revokedByUserId: adminRoles.revokedByUserId,
    })
    .from(adminRoles)
    .where(eq(adminRoles.userId, userId))
    .limit(1);
  return row ?? null;
}

export async function findActiveAdminRoleByPhone(db: Db, phoneE164: string): Promise<{ userId: string; role: AdminRole } | null> {
  const [row] = await db
    .select({ userId: adminRoles.userId, role: adminRoles.role })
    .from(adminRoles)
    .innerJoin(users, eq(users.id, adminRoles.userId))
    .where(and(eq(users.phoneE164, phoneE164), isNull(adminRoles.revokedAt)))
    .limit(1);
  return row ?? null;
}

export async function findActiveOwner(db: Db): Promise<AdminRoleRecord | null> {
  const [row] = await db
    .select({
      userId: adminRoles.userId,
      role: adminRoles.role,
      grantedByUserId: adminRoles.grantedByUserId,
      grantedAt: adminRoles.grantedAt,
      revokedAt: adminRoles.revokedAt,
      revokedByUserId: adminRoles.revokedByUserId,
    })
    .from(adminRoles)
    .where(and(eq(adminRoles.role, 'owner'), isNull(adminRoles.revokedAt)))
    .limit(1);
  return row ?? null;
}

export async function findUserByPhoneE164(db: Db, phoneE164: string): Promise<CurrentUser | null> {
  const [row] = await db
    .select({ id: users.id, phoneE164: users.phoneE164 })
    .from(users)
    .where(eq(users.phoneE164, phoneE164))
    .limit(1);
  return row ?? null;
}

export async function findUserById(db: Db, userId: string): Promise<CurrentUser | null> {
  const [row] = await db
    .select({ id: users.id, phoneE164: users.phoneE164 })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

export async function isUserPhoneVerified(db: Db, user: CurrentUser): Promise<boolean> {
  const [session] = await db
    .select({ id: authSessions.id })
    .from(authSessions)
    .where(eq(authSessions.userId, user.id))
    .limit(1);
  if (session) return true;

  const [consumedChallenge] = await db
    .select({ id: authOtpChallenges.id })
    .from(authOtpChallenges)
    .where(and(eq(authOtpChallenges.phoneE164, user.phoneE164), sql`${authOtpChallenges.consumedAt} IS NOT NULL`))
    .limit(1);
  return Boolean(consumedChallenge);
}

export async function insertAdminAuditLog(
  db: Db,
  entry: {
    actorUserId: string | null;
    action: AdminAuditAction;
    targetUserId: string | null;
    targetRole: AdminRole | null;
    reason: string | null;
    createdAt?: Date;
  },
): Promise<void> {
  await db.insert(adminRoleAuditLog).values({
    actorUserId: entry.actorUserId,
    action: entry.action,
    targetUserId: entry.targetUserId,
    targetRole: entry.targetRole,
    reason: entry.reason ? entry.reason.trim().slice(0, 240) : null,
    ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
  });
}

export interface AdminRoleListRow {
  userId: string;
  phoneE164: string;
  role: AdminRole;
  grantedAt: Date;
  grantedByPhoneE164: string | null;
  revokedAt: Date | null;
  revokedByPhoneE164: string | null;
}

export async function listAdminRoleRows(db: Db): Promise<AdminRoleListRow[]> {
  const result = await db.execute<{
    user_id: string;
    phone_e164: string;
    role: AdminRole;
    granted_at: string | Date;
    granted_by_phone_e164: string | null;
    revoked_at: string | Date | null;
    revoked_by_phone_e164: string | null;
  }>(sql`
    SELECT
      ar.user_id,
      u.phone_e164,
      ar.role,
      ar.granted_at,
      gb.phone_e164 AS granted_by_phone_e164,
      ar.revoked_at,
      rb.phone_e164 AS revoked_by_phone_e164
    FROM admin_roles ar
    JOIN users u ON u.id = ar.user_id
    LEFT JOIN users gb ON gb.id = ar.granted_by_user_id
    LEFT JOIN users rb ON rb.id = ar.revoked_by_user_id
    ORDER BY
      (ar.revoked_at IS NOT NULL) ASC,
      (ar.role = 'owner') DESC,
      ar.granted_at DESC,
      ar.user_id ASC
  `);

  return result.rows.map((row) => ({
    userId: row.user_id,
    phoneE164: row.phone_e164,
    role: row.role,
    grantedAt: new Date(row.granted_at),
    grantedByPhoneE164: row.granted_by_phone_e164,
    revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
    revokedByPhoneE164: row.revoked_by_phone_e164,
  }));
}

export interface AdminAuditListRow {
  id: string;
  action: AdminAuditAction;
  actorPhoneE164: string | null;
  targetPhoneE164: string | null;
  targetRole: AdminRole | null;
  reason: string | null;
  createdAt: Date;
}

export async function listAdminAuditRows(db: Db, limit = 50): Promise<AdminAuditListRow[]> {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const result = await db.execute<{
    id: string;
    action: AdminAuditAction;
    actor_phone_e164: string | null;
    target_phone_e164: string | null;
    target_role: AdminRole | null;
    reason: string | null;
    created_at: string | Date;
  }>(sql`
    SELECT
      l.id,
      l.action,
      actor.phone_e164 AS actor_phone_e164,
      target.phone_e164 AS target_phone_e164,
      l.target_role,
      l.reason,
      l.created_at
    FROM admin_role_audit_log l
    LEFT JOIN users actor ON actor.id = l.actor_user_id
    LEFT JOIN users target ON target.id = l.target_user_id
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT ${safeLimit}
  `);

  return result.rows.map((row) => ({
    id: row.id,
    action: row.action,
    actorPhoneE164: row.actor_phone_e164,
    targetPhoneE164: row.target_phone_e164,
    targetRole: row.target_role,
    reason: row.reason,
    createdAt: new Date(row.created_at),
  }));
}

export async function lockAdminRoles(db: Db): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('astap-admin-roles-v1', 0))`);
}

export async function upsertSuperuserRole(
  db: Db,
  values: { targetUserId: string; actorUserId: string; now: Date },
): Promise<void> {
  await db
    .insert(adminRoles)
    .values({
      userId: values.targetUserId,
      role: 'superuser',
      grantedByUserId: values.actorUserId,
      grantedAt: values.now,
      revokedAt: null,
      revokedByUserId: null,
    })
    .onConflictDoUpdate({
      target: adminRoles.userId,
      set: {
        role: 'superuser',
        grantedByUserId: values.actorUserId,
        grantedAt: values.now,
        revokedAt: null,
        revokedByUserId: null,
      },
    });
}

export async function revokeSuperuserRole(
  db: Db,
  values: { targetUserId: string; actorUserId: string; now: Date },
): Promise<void> {
  await db
    .insert(adminRoles)
    .values({
      userId: values.targetUserId,
      role: 'superuser',
      grantedByUserId: values.actorUserId,
      grantedAt: values.now,
      revokedAt: values.now,
      revokedByUserId: values.actorUserId,
    })
    .onConflictDoUpdate({
      target: adminRoles.userId,
      set: {
        revokedAt: values.now,
        revokedByUserId: values.actorUserId,
      },
    });
}

export async function insertOwnerRole(
  db: Db,
  values: { targetUserId: string; now: Date },
): Promise<void> {
  await db.insert(adminRoles).values({
    userId: values.targetUserId,
    role: 'owner',
    grantedByUserId: values.targetUserId,
    grantedAt: values.now,
    revokedAt: null,
    revokedByUserId: null,
  });
}

export { desc };
