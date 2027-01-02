import { z } from 'zod';
import type { CurrentUser } from '../../identity/contracts/auth.contract';
import type { AdminAuditAction, AdminRole } from '../db/admin-roles.table';

export type { AdminAuditAction, AdminRole };

export type AdminRoleSource = 'db' | 'legacy_env';

export interface AdminSession {
  user: CurrentUser;
  sessionId: string;
  role: AdminRole;
  source: AdminRoleSource;
  sessionCreatedAt: Date;
  stepUpVerifiedAt: Date | null;
  effectiveVerifiedAt: Date;
  stepUpFresh: boolean;
  stepUpExpiresAt: Date;
  stepUpMaxAgeSeconds: number;
}

export interface AdminRoleView {
  userId: string;
  maskedPhone: string;
  role: AdminRole;
  active: boolean;
  grantedAt: string;
  grantedByMaskedPhone: string | null;
  revokedAt: string | null;
  revokedByMaskedPhone: string | null;
}

export interface AdminAuditEntryView {
  id: string;
  action: AdminAuditAction;
  actorMaskedPhone: string | null;
  targetMaskedPhone: string | null;
  targetRole: AdminRole | null;
  reason: string | null;
  createdAt: string;
}

export interface AdminMePayload {
  role: AdminRole;
  source: AdminRoleSource;
  maskedPhone: string;
  testModeActive: boolean;
  stepUpFresh: boolean;
  stepUpExpiresAt: string;
  stepUpMaxAgeSeconds: number;
}

export interface AdminRolesPayload {
  roles: AdminRoleView[];
  audit: AdminAuditEntryView[];
}

export type AdminRbacErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'STEP_UP_REQUIRED'
  | 'INVALID_PHONE'
  | 'INVALID_REQUEST'
  | 'TARGET_USER_NOT_FOUND'
  | 'TARGET_NOT_VERIFIED'
  | 'USER_NOT_VERIFIED'
  | 'CANNOT_MODIFY_OWNER'
  | 'OWNER_ALREADY_EXISTS'
  | 'NOT_ACTIVE';

export class AdminRbacError extends Error {
  constructor(
    public readonly code: AdminRbacErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AdminRbacError';
  }
}

const optionalReasonSchema = z
  .string()
  .trim()
  .max(240)
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const grantSuperuserBodySchema = z.object({
  phone: z.string().trim().min(1).max(64),
  reason: optionalReasonSchema,
}).strict();

export const revokeSuperuserBodySchema = z.object({
  userId: z.uuid().optional(),
  phone: z.string().trim().min(1).max(64).optional(),
  reason: optionalReasonSchema,
}).strict().refine((value) => Boolean(value.userId || value.phone), {
  message: 'Either userId or phone is required',
});

export const testModeBodySchema = z.object({
  enabled: z.boolean(),
}).strict();
