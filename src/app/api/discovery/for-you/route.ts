import { NextRequest, NextResponse } from 'next/server';
import { hasUnsupportedQuery, localeFromApiRequest } from '@/i18n/api';
import { resolveAdminTestModeFromRequest, testModeCacheHeaders } from '@/modules/admin/application/test-mode-session';
import { getInterestFeed } from '@/modules/discovery/application/get-interest-feed';
import { forYouRequestSchema } from '@/modules/discovery/contracts/for-you.contract';
import { searchProductIdSchema } from '@/modules/search/contracts/search.contract';
import { resolveInterestUser } from '../../interests/_auth';

export const runtime = 'nodejs';

const noStoreHeaders = { 'Cache-Control': 'no-store' };

const invalidRequest = (message = 'Некорректный запрос ленты.') =>
  NextResponse.json(
    { error: { code: 'INVALID_FOR_YOU_REQUEST', message } },
    { status: 400, headers: noStoreHeaders },
  );

export async function GET(request: NextRequest): Promise<Response> {
  const locale = localeFromApiRequest(request);
  const auth = await resolveInterestUser(request);
  if (!auth.ok) return auth.response;

  if (hasUnsupportedQuery(request.nextUrl.searchParams, ['productId']) || request.body !== null) {
    return invalidRequest();
  }

  const productParam = request.nextUrl.searchParams.get('productId');
  let productId: string | undefined;
  if (productParam !== null) {
    const parsedProduct = searchProductIdSchema.safeParse(productParam);
    if (!parsedProduct.success) return invalidRequest();
    productId = parsedProduct.data;
  }

  try {
    const { active: testModeActive } = await resolveAdminTestModeFromRequest(request);
    const feed = await getInterestFeed(auth.user.id, undefined, { locale, productId, includeTestMode: testModeActive });
    return NextResponse.json(
      testModeActive ? { ...feed, testMode: true } : feed,
      { status: 200, headers: testModeCacheHeaders(testModeActive) },
    );
  } catch {
    console.error('For-you feed loading failed');
    return NextResponse.json(
      { error: { code: 'FOR_YOU_UNAVAILABLE', message: 'Не удалось загрузить ленту. Попробуйте ещё раз.' } },
      { status: 503, headers: noStoreHeaders },
    );
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const locale = localeFromApiRequest(request);
  const auth = await resolveInterestUser(request);
  if (!auth.ok) return auth.response;

  // Coordinates and filters stay in the POST body, never in query parameters.
  if (hasUnsupportedQuery(request.nextUrl.searchParams, [])) {
    return invalidRequest('Проверьте местоположение и параметры ленты.');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidRequest('Проверьте местоположение и параметры ленты.');
  }

  const parsed = forYouRequestSchema.safeParse(body);
  if (!parsed.success) {
    return invalidRequest('Проверьте местоположение и параметры ленты.');
  }

  try {
    const { active: testModeActive } = await resolveAdminTestModeFromRequest(request);
    const feed = await getInterestFeed(auth.user.id, undefined, {
      locale,
      buyerLocation: parsed.data.buyerLocation,
      productId: parsed.data.productId,
      includeTestMode: testModeActive,
    });
    return NextResponse.json(
      testModeActive ? { ...feed, testMode: true } : feed,
      { status: 200, headers: testModeCacheHeaders(testModeActive) },
    );
  } catch {
    console.error('For-you geo feed loading failed');
    return NextResponse.json(
      { error: { code: 'FOR_YOU_UNAVAILABLE', message: 'Не удалось загрузить ленту. Попробуйте ещё раз.' } },
      { status: 503, headers: noStoreHeaders },
    );
  }
}
