import { localeFromApiRequest } from '@/i18n/api';
import { consumePublicRateLimit } from '@/modules/perimeter/public-rate-limit';
import { listLiveSearchExamples } from '@/modules/search/application/list-live-search-examples';

export const runtime = 'nodejs';

const noStoreHeaders = { 'Cache-Control': 'no-store' };

// UI-25-01/02/03: lightweight read-only endpoint returning up to 5 real products with >= 1 active public offer.
export async function GET(request: Request): Promise<Response> {
  const rateLimit = consumePublicRateLimit(request, 'search-get');
  if (!rateLimit.allowed) {
    if (rateLimit.status === 429) {
      return Response.json(
        { error: { code: 'RATE_LIMITED', message: 'Слишком много запросов. Попробуйте через несколько секунд.' } },
        { status: 429, headers: { ...noStoreHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      );
    }
    return Response.json({ examples: [] }, { status: 503, headers: noStoreHeaders });
  }
  const locale = localeFromApiRequest(request);
  try {
    const examples = await listLiveSearchExamples({ locale, limit: 5 });
    return Response.json({ examples }, { headers: noStoreHeaders });
  } catch {
    console.error('Search examples read failed');
    return Response.json({ examples: [] }, { status: 503, headers: noStoreHeaders });
  }
}
