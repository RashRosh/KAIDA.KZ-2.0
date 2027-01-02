import { desc, sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../../identity/db/users.table';

export type AdminRole = 'owner' | 'superuser';

export type AdminAuditAction =
  | 'bootstrap_owner'
  | 'grant_superuser'
  | 'revoke_superuser'
  | 'denied_privilege_change'
  | 'test_mode_enable'
  | 'test_mode_disable';

export const adminRoles = pgTable('admin_roles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').$type<AdminRole>().notNull(),
  grantedByUserId: uuid('granted_by_user_id').references(() => users.id),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedByUserId: uuid('revoked_by_user_id').references(() => users.id),
}, (table) => [
  check('admin_roles_role_allowed', sql`${table.role} IN ('owner', 'superuser')`),
  uniqueIndex('admin_roles_single_active_owner_uq')
    .on(sql`(1)`)
    .where(sql`${table.role} = 'owner' AND ${table.revokedAt} IS NULL`),
  index('admin_roles_active_role_idx')
    .on(table.role)
    .where(sql`${table.revokedAt} IS NULL`),
]);

export const adminRoleAuditLog = pgTable('admin_role_audit_log', {
  id: uuid('id').defaultRandom().primaryKey(),
  actorUserId: uuid('actor_user_id').references(() => users.id),
  action: text('action').$type<AdminAuditAction>().notNull(),
  targetUserId: uuid('target_user_id').references(() => users.id),
  targetRole: text('target_role').$type<AdminRole>(),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check(
    'admin_role_audit_log_action_allowed',
    sql`${table.action} IN ('bootstrap_owner', 'grant_superuser', 'revoke_superuser', 'denied_privilege_change', 'test_mode_enable', 'test_mode_disable')`,
  ),
  check(
    'admin_role_audit_log_target_role_allowed',
    sql`${table.targetRole} IS NULL OR ${table.targetRole} IN ('owner', 'superuser')`,
  ),
  check(
    'admin_role_audit_log_reason_length',
    sql`${table.reason} IS NULL OR char_length(btrim(${table.reason})) <= 240`,
  ),
  index('admin_role_audit_log_created_at_idx').on(desc(table.createdAt), desc(table.id)),
]);
