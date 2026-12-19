import { NextRequest, NextResponse } from 'next/server';
import { suggestCatalogProducts } from '@/modules/catalog/application/suggest-products';
import { consumePublicRateLimit } from '@/modules/perimeter/public-rate-limit';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'no-store' };

// seller-showcase-editor + B-FUZZY-SUGGEST: catalog suggestions under the product name field; empty for fewer than 2 letters.
export async function GET(request: NextRequest): Promise<Response> {
  const rateLimit = consumePublicRateLimit(request, 'catalog-suggestions');
  if (!rateLimit.allowed) {
    if (rateLimit.status === 429) {
      return NextResponse.json(
        { suggestions: [], error: { code: 'RATE_LIMITED' } },
        { status: 429, headers: { ...noStore, 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      );
    }
    return NextResponse.json(
      { suggestions: [], error: { code: rateLimit.code } },
      { status: 503, headers: noStore },
    );
  }
  const query = (request.nextUrl.searchParams.get('q') ?? '').slice(0, 80);
  const locale = request.nextUrl.searchParams.get('locale') === 'kk' ? 'kk' : 'ru';
  try {
    return NextResponse.json({ suggestions: await suggestCatalogProducts(undefined, query, locale) }, { headers: noStore });
  } catch {
    console.error('Catalog suggestions failed');
    return NextResponse.json({ suggestions: [] }, { status: 503, headers: noStore });
  }
}
