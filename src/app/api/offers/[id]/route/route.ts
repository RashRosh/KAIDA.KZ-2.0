import { z } from 'zod';
import { resolveAdminTestModeFromRequest, testModeCacheHeaders } from '@/modules/admin/application/test-mode-session';
import { resolveBuyerOfferRoute } from '@/modules/offers/application/resolve-buyer-offer-route';
import { build2GisRouteUrl } from '@/modules/offers/routing/build-2gis-route-url';
import { consumePublicRateLimit } from '@/modules/perimeter/public-rate-limit';

export const runtime = 'nodejs';

const noStoreHeaders = { 'Cache-Control': 'no-store' };
const offerIdSchema = z.string().uuid();
const notFoundBody = { error: { code: 'OFFER_ROUTE_NOT_FOUND', message: 'Маршрут недоступен.' } };

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const rateLimit = consumePublicRateLimit(request, 'offer-route-get');
  if (!rateLimit.allowed) {
    if (rateLimit.status === 429) {
      return Response.json(
        { error: { code: 'RATE_LIMITED', message: 'Слишком много запросов. Попробуйте через несколько секунд.' } },
        { status: 429, headers: { ...noStoreHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      );
    }
    return Response.json(
      { error: { code: 'OFFER_ROUTE_UNAVAILABLE', message: 'Не удалось построить маршрут. Попробуйте ещё раз.' } },
      { status: 503, headers: noStoreHeaders },
    );
  }
  const parsedOfferId = offerIdSchema.safeParse((await context.params).id);
  if (!parsedOfferId.success) {
    return Response.json(notFoundBody, { status: 404, headers: noStoreHeaders });
  }

  try {
    const { active: testModeActive } = await resolveAdminTestModeFromRequest(request);
    const destination = await resolveBuyerOfferRoute(parsedOfferId.data, {
      includeAddressForExternalRoute: true,
      includeTestMode: testModeActive,
    });
    if (!destination) {
      return Response.json(notFoundBody, { status: 404, headers: testModeCacheHeaders(testModeActive) });
    }

    return new Response(null, {
      status: 302,
      headers: {
        ...testModeCacheHeaders(testModeActive),
        Location: build2GisRouteUrl(destination),
      },
    });
  } catch {
    console.error('Buyer Offer route resolution failed');
    return Response.json(
      { error: { code: 'OFFER_ROUTE_UNAVAILABLE', message: 'Не удалось построить маршрут. Попробуйте ещё раз.' } },
      { status: 503, headers: noStoreHeaders },
    );
  }
}
