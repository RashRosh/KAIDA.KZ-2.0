import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { findActiveAdminRoleByPhone } from '../../admin/infrastructure/admin-rbac.repository';
import { parseOperatorPhones } from '../../moderation/config/operator-access.config';
import {
  isPhoneInPilotSellerAllowlist,
  phoneOwnsExistingSeller,
} from '../../sellers/application/pilot-seller-access';
import { sellers } from '../../sellers/db/sellers.table';
import { otpPolicy } from './otp-policy';
import { loadIdentityConfig, type IdentityConfig } from '../config/identity.config';
import { decryptOtpEnvelope } from '../crypto/otp-envelope';
import { contactVerificationChallenges } from '../db/contact-verification-challenges.table';
import { users } from '../db/users.table';
import type { OtpPurpose } from '../delivery/otp-delivery';
import {
  claimTokenForOperatorManualOtp,
  findLatestActiveTokenForPhone,
} from '../delivery/telegram-otp.repository';
import { InvalidPhoneError, normalizeKzPhone } from '../phone/normalize-phone';
import { systemIdentityClock, type IdentityClock } from '../time/identity-clock';

export type OperatorManualOtpErrorCode =
  | 'INVALID_PHONE'
  | 'INVALID_REASON'
  | 'OPERATOR_TARGET_FORBIDDEN'
  | 'PILOT_SELLER_REQUIRED'
  | 'NO_ACTIVE_OTP';

export class OperatorManualOtpError extends Error {
  constructor(
    public readonly code: OperatorManualOtpErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'OperatorManualOtpError';
  }
}

export interface OperatorManualOtpResult {
  phoneE164: string;
  purpose: OtpPurpose;
  code: string;
  expiresAt: Date;
}

async function hasEligibleSellerPointContactChallenge(
  db: Pick<Database, 'select'>,
  targetPhoneE164: string,
  now: Date,
  maxFailures: number,
  env: Readonly<Record<string, string | undefined>>,
): Promise<boolean> {
  const [challenge] = await db.select({
    ownerUserId: contactVerificationChallenges.ownerUserId,
    ownerPhoneE164: users.phoneE164,
    sellerId: sellers.id,
  })
    .from(contactVerificationChallenges)
    .innerJoin(users, eq(users.id, contactVerificationChallenges.ownerUserId))
    .innerJoin(sellers, eq(sellers.ownerUserId, users.id))
    .where(and(
      eq(contactVerificationChallenges.phoneE164, targetPhoneE164),
      isNull(contactVerificationChallenges.consumedAt),
      isNull(contactVerificationChallenges.supersededAt),
      gt(contactVerificationChallenges.expiresAt, now),
      lt(contactVerificationChallenges.failedAttempts, maxFailures),
    ))
    .orderBy(desc(contactVerificationChallenges.createdAt))
    .limit(1);

  if (!challenge) return false;
  // Decision 3A: the owner must be an existing or allowlisted pilot seller (never an operator target).
  if (await isPhoneInPilotSellerAllowlist(db, challenge.ownerPhoneE164, env)) return true;
  return Boolean(challenge.sellerId);
}

export async function revealOperatorManualOtp(
  input: { operatorUserId: string; phone: string; reason: string },
  dependencies: {
    database?: Database;
    clock?: IdentityClock;
    config?: IdentityConfig;
    env?: Readonly<Record<string, string | undefined>>;
  } = {},
): Promise<OperatorManualOtpResult> {
  let targetPhoneE164: string;
  try {
    targetPhoneE164 = normalizeKzPhone(input.phone);
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      throw new OperatorManualOtpError('INVALID_PHONE', 400, 'Введите корректный номер телефона (+7…).');
    }
    throw error;
  }

  const reason = input.reason.trim();
  if (reason.length < 1 || reason.length > 200) {
    throw new OperatorManualOtpError('INVALID_REASON', 400, 'Укажите короткую причину выдачи кода (до 200 символов).');
  }

  const env = dependencies.env ?? process.env;
  const operatorPhones = parseOperatorPhones(env.OPERATOR_PHONES);
  if (operatorPhones.has(targetPhoneE164)) {
    throw new OperatorManualOtpError('OPERATOR_TARGET_FORBIDDEN', 403, 'Нельзя выдавать ручной код для номера оператора.');
  }

  const db = dependencies.database ?? getDatabase();
  const activeAdminTarget = await findActiveAdminRoleByPhone(db, targetPhoneE164);
  if (activeAdminTarget) {
    throw new OperatorManualOtpError('OPERATOR_TARGET_FORBIDDEN', 403, 'Нельзя выдавать ручной код для номера администратора.');
  }
  const clock = dependencies.clock ?? systemIdentityClock;
  const config = dependencies.config ?? loadIdentityConfig();
  const maxFailures = otpPolicy(config).maxFailures;
  const now = clock();

  // Decision 2A + 3A: strictly restricted to allowlisted / existing pilot sellers (and their extra point phones).
  const isAllowlisted = await isPhoneInPilotSellerAllowlist(db, targetPhoneE164, env);
  const ownsSeller = isAllowlisted ? true : await phoneOwnsExistingSeller(db, targetPhoneE164);
  const hasSellerPointContact = ownsSeller
    ? true
    : await hasEligibleSellerPointContactChallenge(db, targetPhoneE164, now, maxFailures, env);

  if (!isAllowlisted && !ownsSeller && !hasSellerPointContact) {
    throw new OperatorManualOtpError(
      'PILOT_SELLER_REQUIRED',
      403,
      'Ручная выдача кода доступна только для приглашённых или действующих продавцов пилота.',
    );
  }

  const token = await findLatestActiveTokenForPhone(db, targetPhoneE164, now);
  if (!token) {
    throw new OperatorManualOtpError(
      'NO_ACTIVE_OTP',
      404,
      'Нет активного неполученного кода для этого номера. Попросите продавца сначала нажать «Получить код».',
    );
  }

  // If the phone is NOT itself allowlisted/seller-owned, only allow its point_contact challenge (never a buyer login).
  if (!isAllowlisted && !ownsSeller && token.purpose !== 'point_contact') {
    throw new OperatorManualOtpError(
      'PILOT_SELLER_REQUIRED',
      403,
      'Ручная выдача кода для входа доступна только для допущенных продавцов пилота.',
    );
  }

  const claimed = await claimTokenForOperatorManualOtp(db, {
    tokenDigest: token.tokenDigest,
    operatorUserId: input.operatorUserId,
    targetPhoneE164,
    purpose: token.purpose,
    challengeId: token.challengeId,
    reason,
    now,
    maxFailures: otpPolicy(config).maxFailures,
    decrypt: (codeEncrypted) => decryptOtpEnvelope(
      config.otpHmacSecret,
      { purpose: token.purpose, challengeId: token.challengeId, phoneE164: targetPhoneE164 },
      codeEncrypted,
    ),
  });

  if (!claimed) {
    throw new OperatorManualOtpError(
      'NO_ACTIVE_OTP',
      404,
      'Код уже выдан, использован или истёк. Попросите продавца запросить новый код.',
    );
  }

  return {
    phoneE164: targetPhoneE164,
    purpose: token.purpose,
    code: claimed.code,
    expiresAt: claimed.expiresAt,
  };
}
