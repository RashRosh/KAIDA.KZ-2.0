import { NextRequest, NextResponse } from 'next/server';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { AuthError } from '@/modules/identity/contracts/auth.contract';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { LocationNotFoundError, SellerRequiredError } from '@/modules/locations/application/location-errors';
import { InvalidPointPhoneError, PointContactNotOnPointError } from '@/modules/locations/details/point-details.contract';
import { InvalidTelegramUsernameError } from '@/modules/locations/details/telegram-username';
import { sameOrigin } from '@/modules/perimeter/same-origin';
import { TelegramContactError } from '@/modules/sellers/telegram-contact/telegram-contact.contract';

export const noStore = { 'Cache-Control': 'no-store' };

export function fail(code: string, message: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status, headers: noStore });
}

export async function currentUserOr401(request: NextRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request)) {
    return fail('FORBIDDEN', 'FORBIDDEN', 403);
  }
  try {
    const user = await resolveCurrentUser(request.cookies.get(SESSION_COOKIE_NAME)?.value);
    return user ?? fail('AUTH_REQUIRED', 'Войдите, чтобы изменить торговую точку.', 401);
  } catch {
    console.error('Point details current user resolution failed');
    return fail('AUTH_UNAVAILABLE', 'Не удалось проверить вход.', 503);
  }
}

// Known domain errors of point details, codes and verification; anything else is a 503 without details.
export function pointErrorResponse(error: unknown, context: string) {
  if (error instanceof InvalidPointPhoneError) return fail(error.code, error.message, 400, { field: error.field });
  if (error instanceof InvalidTelegramUsernameError) return fail(error.code, error.message, 400, { field: 'telegram', reason: error.reason });
  if (error instanceof PointContactNotOnPointError) return fail(error.code, error.message, 409);
  if (error instanceof TelegramContactError) return fail(error.code, error.message, error.status);
  if (error instanceof SellerRequiredError) return fail(error.code, error.message, 409);
  if (error instanceof LocationNotFoundError) return fail(error.code, error.message, 404);
  if (error instanceof AuthError) {
    if (error.retryAfterSeconds !== undefined) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            retryAfterSeconds: error.retryAfterSeconds,
            ...(error.preservesCurrentCode ? { preservesCurrentCode: true } : {}),
          },
        },
        { status: error.status, headers: { ...noStore, 'Retry-After': String(error.retryAfterSeconds) } },
      );
    }
    return fail(error.code, error.message, error.status);
  }
  console.error(`${context} failed`);
  return fail('POINT_DETAILS_UNAVAILABLE', 'Не удалось сохранить данные точки.', 503);
}
