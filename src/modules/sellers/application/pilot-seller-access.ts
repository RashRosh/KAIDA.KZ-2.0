import { desc, eq } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { InvalidPhoneError, normalizeKzPhone } from '../../identity/phone/normalize-phone';
import { users } from '../../identity/db/users.table';
import { isAdminRbacStrict } from '../../admin/config/admin-rbac.config';
import { findAdminRoleByUserId } from '../../admin/infrastructure/admin-rbac.repository';
import { parseOperatorPhones } from '../../moderation/config/operator-access.config';
import {
  readPilotSellerAllowlistMode,
  readPilotSellerEnvPhones,
  type PilotSellerAllowlistEnvironment,
} from '../config/pilot-seller-allowlist.config';
import { pilotSellerAllowlist } from '../db/pilot-seller-allowlist.table';
import { sellers } from '../db/sellers.table';
import { findSellerByOwner } from '../infrastructure/sellers.repository';

export interface PilotSellerAllowlistEntry {
  phoneE164: string;
  note: string;
  createdAt: Date;
}

export async function isPhoneInPilotSellerAllowlist(
  db: Pick<Database, 'select'>,
  phoneE164: string,
  env: PilotSellerAllowlistEnvironment = process.env,
): Promise<boolean> {
  if (readPilotSellerEnvPhones(env).has(phoneE164)) return true;
  const [row] = await db.select({ phoneE164: pilotSellerAllowlist.phoneE164 })
    .from(pilotSellerAllowlist)
    .where(eq(pilotSellerAllowlist.phoneE164, phoneE164))
    .limit(1);
  return Boolean(row);
}

export async function phoneOwnsExistingSeller(
  db: Pick<Database, 'select'>,
  phoneE164: string,
): Promise<boolean> {
  const [row] = await db.select({ sellerId: sellers.id })
    .from(sellers)
    .innerJoin(users, eq(users.id, sellers.ownerUserId))
    .where(eq(users.phoneE164, phoneE164))
    .limit(1);
  return Boolean(row);
}

export async function isPilotSellerAllowed(
  user: { id: string; phoneE164: string },
  dependencies: { database?: Database; env?: PilotSellerAllowlistEnvironment } = {},
): Promise<boolean> {
  const env = dependencies.env ?? process.env;
  if (readPilotSellerAllowlistMode(env) === 'off') return true;
  const db = dependencies.database ?? getDatabase();
  const adminRole = await findAdminRoleByUserId(db, user.id);
  if (adminRole) {
    if (adminRole.revokedAt === null) return true;
  } else if (!isAdminRbacStrict(env) && parseOperatorPhones(env.OPERATOR_PHONES).has(user.phoneE164)) {
    return true;
  }
  if (await isPhoneInPilotSellerAllowlist(db, user.phoneE164, env)) return true;
  const existingSeller = await findSellerByOwner(db, user.id);
  return Boolean(existingSeller);
}

export async function checkPushSellerAccess(
  user: { id: string; phoneE164: string },
  dependencies: { database?: Database; env?: PilotSellerAllowlistEnvironment } = {},
): Promise<'allowed' | 'invite_only' | 'seller_required'> {
  const db = dependencies.database ?? getDatabase();
  if (!(await isPilotSellerAllowed(user, { database: db, env: dependencies.env }))) {
    return 'invite_only';
  }
  const existingSeller = await findSellerByOwner(db, user.id);
  return existingSeller ? 'allowed' : 'seller_required';
}

export async function listPilotSellerAllowlist(
  db: Pick<Database, 'select'> = getDatabase(),
): Promise<PilotSellerAllowlistEntry[]> {
  return db.select({
    phoneE164: pilotSellerAllowlist.phoneE164,
    note: pilotSellerAllowlist.note,
    createdAt: pilotSellerAllowlist.createdAt,
  }).from(pilotSellerAllowlist).orderBy(desc(pilotSellerAllowlist.createdAt));
}

export async function addPilotSellerAllowlistEntry(
  input: { phone: string; note?: string; addedByUserId: string },
  db: Database = getDatabase(),
): Promise<PilotSellerAllowlistEntry> {
  const phoneE164 = normalizeKzPhone(input.phone);
  const note = (input.note ?? '').trim().slice(0, 200);
  const [row] = await db.insert(pilotSellerAllowlist).values({
    phoneE164,
    note,
    addedByUserId: input.addedByUserId,
  }).onConflictDoUpdate({
    target: pilotSellerAllowlist.phoneE164,
    set: { note, addedByUserId: input.addedByUserId },
  }).returning({
    phoneE164: pilotSellerAllowlist.phoneE164,
    note: pilotSellerAllowlist.note,
    createdAt: pilotSellerAllowlist.createdAt,
  });
  return row!;
}

export async function removePilotSellerAllowlistEntry(
  rawPhone: string,
  db: Database = getDatabase(),
): Promise<{ phoneE164: string; removed: boolean }> {
  const phoneE164 = normalizeKzPhone(rawPhone);
  const deleted = await db.delete(pilotSellerAllowlist)
    .where(eq(pilotSellerAllowlist.phoneE164, phoneE164))
    .returning({ phoneE164: pilotSellerAllowlist.phoneE164 });
  return { phoneE164, removed: deleted.length > 0 };
}

export { InvalidPhoneError };
