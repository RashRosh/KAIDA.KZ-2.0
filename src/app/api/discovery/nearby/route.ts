import { resolveAdminTestModeFromRequest, testModeCacheHeaders } from '@/modules/admin/application/test-mode-session';
import { findNearbyOffers } from '@/modules/discovery/application/find-nearby-offers';
import { nearbyRequestSchema } from '@/modules/discovery/contracts/discovery.contract';
import { consumePublicRateLimit } from '@/modules/perimeter/public-rate-limit';
import { localeFromApiRequest } from '../../../../i18n/api';

export const runtime = 'nodejs';

const noStoreHeaders = { 'Cache-Control': 'no-store' };
const invalidRequestBody = {
  error: {
    code: 'INVALID_NEARBY_REQUEST',
    message: 'Проверьте местоположение.',
  },
};

export async function POST(request: Request): Promise<Response> {
  const rateLimit = consumePublicRateLimit(request, 'nearby-post');
  if (!rateLimit.allowed) {
    if (rateLimit.status === 429) {
      return Response.json(
        { error: { code: 'RATE_LIMITED', message: 'Слишком много запросов. Попробуйте через несколько секунд.' } },
        { status: 429, headers: { ...noStoreHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      );
    }
    return Response.json(
      { error: { code: 'NEARBY_UNAVAILABLE', message: 'Не удалось загрузить предложения рядом. Попробуйте ещё раз.' } },
      { status: 503, headers: noStoreHeaders },
    );
  }
  const locale = localeFromApiRequest(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(invalidRequestBody, { status: 400, headers: noStoreHeaders });
  }

  const parsed = nearbyRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(invalidRequestBody, { status: 400, headers: noStoreHeaders });
  }

  try {
    const { active: testModeActive } = await resolveAdminTestModeFromRequest(request);
    const result = await findNearbyOffers(parsed.data.buyerLocation, undefined, { locale, includeTestMode: testModeActive });
    return Response.json(
      testModeActive ? { ...result, testMode: true } : result,
      { headers: testModeCacheHeaders(testModeActive) },
    );
  } catch {
    console.error('Nearby discovery request failed');
    return Response.json(
      { error: { code: 'NEARBY_UNAVAILABLE', message: 'Не удалось загрузить предложения рядом. Попробуйте ещё раз.' } },
      { status: 503, headers: noStoreHeaders },
    );
  }
}
