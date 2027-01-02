import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { resolveAdminTestModeFromRequest } from '@/modules/admin/application/test-mode-session';
import { recordBuyerActionEvent } from '@/modules/buyer-action-events/application/record-buyer-action-event';
import { buyerActionEventSchema } from '@/modules/buyer-action-events/contracts/buyer-action-event.contract';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { consumePublicRateLimit } from '@/modules/perimeter/public-rate-limit';
import { guestKeyHash, setVisitorCookie, visitorToken } from '../../_visitor';
import { privateHeaders, sameOrigin } from '../../../reports/_http';

export const runtime = 'nodejs';

const uuidSchema = z.uuid();
const error = (code: string, status: number) => NextResponse.json({ error: { code } }, { status, headers: privateHeaders });

// buyer-action-events §3.3: one buyer tap on «Маршрут» or a contact button, sent by the page with sendBeacon. Accepted taps get
// 204 whether or not the event was finally written: the answer never tells the caller what was recorded.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return error('FORBIDDEN', 403);
  const rateLimit = consumePublicRateLimit(request, 'action-events-post');
  if (!rateLimit.allowed) {
    if (rateLimit.status === 429) {
      return NextResponse.json(
        { error: { code: 'RATE_LIMITED' } },
        { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      );
    }
    return NextResponse.json(
      { error: { code: 'ACTION_EVENTS_UNAVAILABLE' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const parsedId = uuidSchema.safeParse((await context.params).id);
  if (!parsedId.success) return error('NOT_FOUND', 404);
  // sendBeacon may send the JSON as text/plain, so the body is read as text.
  const text = await request.text().catch(() => '');
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { body = null; }
  const parsedBody = buyerActionEventSchema.safeParse(body);
  if (!parsedBody.success) return error('INVALID_ACTION_EVENT', 400);

  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const { active: testModeActive } = await resolveAdminTestModeFromRequest(request);
  // seller-rating §3.6: the anonymous browser key is kept only while visit outcomes are enabled.
  const browser = reportsEnabled() ? visitorToken(request) : null;
  const status = await recordBuyerActionEvent(parsedId.data, parsedBody.data, {
    resolveUserId: async () => (await resolveCurrentUser(sessionToken))?.id ?? null,
    ...(browser ? { guestKeyHash: guestKeyHash(browser.token) } : {}),
    testModeActive,
  });
  if (status === 'not_found') return error('NOT_FOUND', 404);
  const response = new NextResponse(null, { status: 204, headers: privateHeaders });
  if (browser?.minted) setVisitorCookie(response, browser.token);
  return response;
}
