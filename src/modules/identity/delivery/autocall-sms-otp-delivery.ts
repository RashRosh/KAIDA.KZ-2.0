import type { Database } from '../../../db/client';
import { getDatabase } from '../../../db/client';
import { AuthError } from '../contracts/auth.contract';
import { systemIdentityClock, type IdentityClock } from '../time/identity-clock';
import type { OtpDelivery, OtpDeliveryInput, OtpPurpose, SmsOtpSentReceipt } from './otp-delivery';
import {
  createDatabaseSmsOtpGuardStore,
  type SmsOtpFinalDispatchStatus,
  type SmsOtpGuardStore,
} from './sms-otp-guard.repository';

export const AUTOCALL_MIN_TTL_SECONDS = 30;
export const AUTOCALL_MAX_TTL_SECONDS = 300;
const KZ_MOBILE_E164_PATTERN = /^\+77[0-9]{9}$/;
const SIX_DIGIT_OTP_PATTERN = /^[0-9]{6}$/;
const MAX_RETRY_AFTER_SECONDS = 900;

const KNOWN_PROVIDER_ERROR_CODES = new Set([
  'insufficient_balance',
  'invalid_number',
  'country_not_allowed',
  'channel_unavailable',
  'number_blocked',
  'law_restricted',
  'too_many_requests',
  'resend_too_soon',
  'daily_limit',
  'api_key_scope',
  'api_key_ip',
  'account_blocked',
  'sms_not_verified',
]);

export interface AutoCallSmsDeliveryConfig {
  apiToken: string;
  apiBaseUrl: URL;
  brand?: string;
  dailyCap: number;
  totalCap: number;
  timeoutMs: number;
}

export interface AutoCallSmsDeliveryDependencies {
  database?: Database;
  guardStore?: SmsOtpGuardStore;
  clock?: IdentityClock;
  fetchImpl?: typeof fetch;
  logger?: Pick<typeof console, 'warn' | 'error'>;
}

function buildCustomId(purpose: OtpPurpose, challengeId: string): string {
  const prefix = purpose === 'point_contact' ? 'astap-point-' : 'astap-login-';
  return `${prefix}${challengeId}`.slice(0, 64);
}

function buildIdempotencyKey(challengeId: string): string {
  return `astap-otp-${challengeId}`.slice(0, 255);
}

function formatUtcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseSafeRetryAfter(body: unknown, headerValue: string | null): number | undefined {
  let candidate: number | null = null;
  if (body && typeof body === 'object' && 'retry_after' in body) {
    const raw = (body as { retry_after?: unknown }).retry_after;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      candidate = Math.ceil(raw);
    } else if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
      candidate = Number.parseInt(raw.trim(), 10);
    }
  }
  if (candidate === null && headerValue && /^\d+$/.test(headerValue.trim())) {
    candidate = Number.parseInt(headerValue.trim(), 10);
  }
  if (candidate === null || !Number.isSafeInteger(candidate) || candidate < 1) {
    return undefined;
  }
  return Math.min(MAX_RETRY_AFTER_SECONDS, candidate);
}

function parseSafeErrorCode(body: unknown): string {
  if (!body || typeof body !== 'object') return 'unknown';
  const obj = body as { error?: unknown; reason?: unknown };
  for (const field of [obj.error, obj.reason]) {
    if (typeof field === 'string' && KNOWN_PROVIDER_ERROR_CODES.has(field)) {
      return field;
    }
  }
  return 'unknown';
}

// Per AutoCall OpenAPI `Otp` schema (`status`: pending | sent | delivered | read | verified | expired | failed):
// accept a 2xx response as confirmed sent ONLY when `id` is a finite number, `channel === 'sms'`,
// and `status` is strictly `'sent'` or `'delivered'`.
function isConfirmedSentSmsResponse(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const obj = body as { id?: unknown; channel?: unknown; status?: unknown };
  return (
    typeof obj.id === 'number'
    && Number.isFinite(obj.id)
    && obj.channel === 'sms'
    && (obj.status === 'sent' || obj.status === 'delivered')
  );
}

function safeLog(
  logger: Pick<typeof console, 'warn' | 'error'>,
  level: 'warn' | 'error',
  fields: Record<string, string | number>,
): void {
  logger[level](JSON.stringify(fields));
}

async function safeFinalize(
  guardStore: SmsOtpGuardStore,
  challengeId: string,
  status: SmsOtpFinalDispatchStatus,
  clock: IdentityClock,
): Promise<void> {
  try {
    await guardStore.finalize({ challengeId, status, completedAt: clock() });
  } catch {
    // Fail-closed: if finalize fails, row stays 'pending', which remains conservatively counted.
  }
}

export function createAutoCallSmsOtpDelivery(
  config: AutoCallSmsDeliveryConfig,
  dependencies: AutoCallSmsDeliveryDependencies = {},
): OtpDelivery<SmsOtpSentReceipt> {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const logger = dependencies.logger ?? console;

  return {
    async deliver(input: OtpDeliveryInput): Promise<SmsOtpSentReceipt> {
      const clock = dependencies.clock ?? systemIdentityClock;
      const purpose: OtpPurpose = input.purpose ?? 'login';
      const language: 'ru' | 'kk' = input.locale === 'kk' ? 'kk' : 'ru';

      if (!KZ_MOBILE_E164_PATTERN.test(input.phoneE164)) {
        throw new AuthError('INVALID_PHONE', 400, 'Введите корректный номер телефона.');
      }
      if (!SIX_DIGIT_OTP_PATTERN.test(input.code)) {
        throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
      }

      const now = clock();
      const remainingSeconds = Math.floor((input.expiresAt.getTime() - now.getTime()) / 1000);
      if (remainingSeconds < AUTOCALL_MIN_TTL_SECONDS) {
        safeLog(logger, 'warn', {
          event: 'autocall_sms_otp_ttl_rejected',
          purpose,
          remainingSeconds,
        });
        throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
      }
      const ttl = Math.min(AUTOCALL_MAX_TTL_SECONDS, remainingSeconds);

      const guardStore = dependencies.guardStore
        ?? createDatabaseSmsOtpGuardStore(dependencies.database ?? getDatabase());
      const dayUtc = formatUtcDay(now);
      const reservation = await guardStore.reserve({
        challengeId: input.challengeId,
        dayUtc,
        purpose,
        dailyCap: config.dailyCap,
        totalCap: config.totalCap,
        now,
      });

      if (!reservation.ok) {
        if (reservation.reason === 'daily_cap_reached') {
          safeLog(logger, 'warn', {
            event: 'autocall_sms_otp_daily_cap_reached',
            dayUtc,
            dailyCap: config.dailyCap,
            purpose,
          });
          throw new AuthError(
            'SMS_DAILY_CAP_REACHED',
            503,
            'Отправка SMS временно недоступна. Попробуйте позже.',
          );
        }
        if (reservation.reason === 'total_cap_reached') {
          safeLog(logger, 'warn', {
            event: 'autocall_sms_otp_total_cap_reached',
            totalCap: config.totalCap,
            purpose,
          });
          throw new AuthError(
            'SMS_TOTAL_CAP_REACHED',
            503,
            'Отправка SMS временно недоступна. Попробуйте позже.',
          );
        }
        safeLog(logger, 'warn', {
          event: 'autocall_sms_otp_duplicate_blocked',
          purpose,
        });
        throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
      }

      const payload: Record<string, unknown> = {
        number: input.phoneE164,
        code: input.code,
        language,
        ttl,
        custom_id: buildCustomId(purpose, input.challengeId),
      };
      if (config.brand) {
        payload.brand = config.brand;
      }

      const endpoint = `${config.apiBaseUrl.href.replace(/\/+$/, '')}/otp/sms`;
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.apiToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Idempotency-Key': buildIdempotencyKey(input.challengeId),
          },
          body: JSON.stringify(payload),
          redirect: 'error',
          signal: AbortSignal.timeout(config.timeoutMs),
        });
      } catch (error) {
        await safeFinalize(guardStore, input.challengeId, 'ambiguous_timeout', clock);
        const kind = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
          ? 'timeout'
          : 'network';
        safeLog(logger, 'error', {
          event: 'autocall_sms_otp_ambiguous',
          kind,
          purpose,
        });
        throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
      }

      if (response.status === 201 || response.status === 200) {
        const body = await response.json().catch(() => null) as unknown;
        if (isConfirmedSentSmsResponse(body)) {
          await safeFinalize(guardStore, input.challengeId, 'sent', clock);
          return { mode: 'sms', status: 'sent' };
        }
        // Any non-(sent|delivered) 2xx status (`pending`, `failed`, `expired`, `read`, `verified`, unknown,
        // wrong channel, missing numeric `id`, or malformed JSON) is NOT confirmed sent -> fail closed as
        // `ambiguous_timeout` (conservatively counted toward both daily and total caps) and never retry.
        await safeFinalize(guardStore, input.challengeId, 'ambiguous_timeout', clock);
        safeLog(logger, 'error', {
          event: 'autocall_sms_otp_ambiguous',
          kind: 'unconfirmed_2xx_response',
          httpStatus: response.status,
          purpose,
        });
        throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
      }

      if (response.status === 429) {
        const body = await response.json().catch(() => null) as unknown;
        await safeFinalize(guardStore, input.challengeId, 'failed', clock);
        const retryAfterSeconds = parseSafeRetryAfter(body, response.headers.get('retry-after'));
        safeLog(logger, 'warn', {
          event: 'autocall_sms_otp_rejected',
          httpStatus: 429,
          providerCode: parseSafeErrorCode(body),
          purpose,
        });
        throw new AuthError(
          'OTP_RATE_LIMITED',
          429,
          'Подождите перед запросом нового кода.',
          retryAfterSeconds,
          true,
        );
      }

      if (response.status >= 500 || response.status === 408 || response.status === 409) {
        await safeFinalize(guardStore, input.challengeId, 'ambiguous_timeout', clock);
        safeLog(logger, 'error', {
          event: 'autocall_sms_otp_ambiguous',
          kind: response.status >= 500 ? 'http_5xx' : 'http_ambiguous_4xx',
          httpStatus: response.status,
          purpose,
        });
        throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
      }

      // Clear provider refusal (401, 402, 403, 422, 451, etc.): never retry, still conservatively counted in budget.
      const body = await response.json().catch(() => null) as unknown;
      await safeFinalize(guardStore, input.challengeId, 'failed', clock);
      safeLog(logger, 'error', {
        event: 'autocall_sms_otp_rejected',
        httpStatus: response.status,
        providerCode: parseSafeErrorCode(body),
        purpose,
      });
      throw new AuthError('AUTH_UNAVAILABLE', 503, 'Не удалось отправить код. Попробуйте ещё раз.');
    },
  };
}
