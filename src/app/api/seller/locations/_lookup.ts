import { NextResponse, type NextRequest } from 'next/server';
import { createPublicRateLimiter } from '@/modules/perimeter/public-rate-limit';
import { isPilotSellerAllowed } from '@/modules/sellers/application/pilot-seller-access';
import { currentUserOr401, fail, noStore } from '../points/_shared';

// Separate buckets from buyer traffic, reusing the perimeter's geo request rules.
const limiter = createPublicRateLimiter();

export async function lookupFailure(request: NextRequest): Promise<Response | null> {
  const user = await currentUserOr401(request);
  if (user instanceof Response) return user;
  try {
    if (!(await isPilotSellerAllowed(user))) {
      return fail('PILOT_SELLER_INVITE_ONLY', 'Кабинет продавца открыт по приглашению в пилот ASTAP.', 403);
    }
  } catch {
    return fail('AUTH_UNAVAILABLE', 'Не удалось проверить вход.', 503);
  }

  const scope = request.method === 'GET' ? 'offer-route-get' : 'nearby-post';
  const limit = limiter.consume(scope, request.headers.get('x-kaida-client-ip'));
  if (limit.allowed) return null;
  const message = limit.status === 429
    ? 'Слишком много запросов. Попробуйте позже.'
    : 'Не удалось проверить лимит запросов. Попробуйте позже.';
  return NextResponse.json({ error: { code: limit.code, message, retryAfterSeconds: limit.retryAfterSeconds } }, {
    status: limit.status, headers: { ...noStore, 'Retry-After': String(limit.retryAfterSeconds) },
  });
}
