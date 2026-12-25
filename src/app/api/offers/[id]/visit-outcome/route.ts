import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { submitVisitOutcomeSchema, VisitOutcomeError } from '@/modules/moderation/contracts/visit-outcome.contract';
import { submitVisitOutcome } from '@/modules/moderation/application/visit-outcomes';
import { consumePublicRateLimit } from '@/modules/perimeter/public-rate-limit';
import { existingVisitorToken, guestKeyHash, setVisitorCookie, visitorToken } from '../../_visitor';
import { missing, privateHeaders, sameOrigin } from '../../../reports/_http';

export const runtime = 'nodejs';

const uuidSchema = z.uuid();

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!reportsEnabled()) return missing();
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN' } }, { status: 403, headers: privateHeaders });
  }
  const parsedId = uuidSchema.safeParse((await context.params).id);
  if (!parsedId.success) {
    return NextResponse.json({ error: { code: 'NOT_FOUND' } }, { status: 404, headers: privateHeaders });
  }
  const parsedBody = submitVisitOutcomeSchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) {
    return NextResponse.json({ error: { code: 'INVALID_OUTCOME' } }, { status: 400, headers: privateHeaders });
  }

  try {
    const user = await resolveCurrentUser(request.cookies.get(SESSION_COOKIE_NAME)?.value);
    const browserToken = existingVisitorToken(request);
    if (!user && browserToken === null) {
      const cookielessLimit = consumePublicRateLimit(request, 'visit-outcome-cookieless');
      if (!cookielessLimit.allowed) {
        if (cookielessLimit.status === 429) {
          return NextResponse.json(
            { error: { code: 'RATE_LIMITED' } },
            { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(cookielessLimit.retryAfterSeconds) } },
          );
        }
        return NextResponse.json(
          { error: { code: 'OUTCOME_UNAVAILABLE' } },
          { status: 503, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }
    const rateLimit = consumePublicRateLimit(request, user ? 'visit-outcome-user' : 'visit-outcome-guest');
    if (!rateLimit.allowed) {
      if (rateLimit.status === 429) {
        return NextResponse.json(
          { error: { code: 'RATE_LIMITED' } },
          { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(rateLimit.retryAfterSeconds) } },
        );
      }
      return NextResponse.json(
        { error: { code: 'OUTCOME_UNAVAILABLE' } },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    let mintVisitorToken: string | null = null;
    const actor = user
      ? { kind: 'user' as const, userId: user.id, browserKeyHash: browserToken ? guestKeyHash(browserToken) : null }
      : (() => {
        const { token, minted } = visitorToken(request);
        if (minted) mintVisitorToken = token;
        return { kind: 'guest' as const, anonymousKeyHash: guestKeyHash(token) };
      })();

    const result = await submitVisitOutcome(actor, parsedId.data, parsedBody.data);
    const response = NextResponse.json(result, { headers: privateHeaders });
    if (mintVisitorToken) setVisitorCookie(response, mintVisitorToken);
    return response;
  } catch (error) {
    if (error instanceof VisitOutcomeError) {
      return NextResponse.json({ error: { code: error.code } }, { status: error.status, headers: privateHeaders });
    }
    return NextResponse.json({ error: { code: 'OUTCOME_FAILED' } }, { status: 500, headers: privateHeaders });
  }
}
