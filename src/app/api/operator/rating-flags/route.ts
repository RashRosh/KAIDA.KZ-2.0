import { NextResponse, type NextRequest } from 'next/server';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { listRatingFlags, resolveRatingFlag } from '@/modules/seller-rating/application/operator-rating';
import { resolveRatingFlagSchema } from '@/modules/seller-rating/contracts/seller-rating.contract';
import { operatorOf, unavailable } from '../_operator';
import { missing, privateHeaders, sameOrigin } from '../../reports/_http';
import { ratingFailure } from '../../seller/complaints/_http';

export const runtime = 'nodejs';

// seller-rating §3.5: open anomaly and complaints-threshold records the operator must resolve.
export async function GET(request: NextRequest) {
  if (!reportsEnabled()) return missing();
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return missing();
  try {
    return NextResponse.json({ flags: await listRatingFlags() }, { headers: privateHeaders });
  } catch (error) {
    return ratingFailure(error);
  }
}

export async function POST(request: NextRequest) {
  if (!reportsEnabled()) return missing();
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return missing();
  if (!sameOrigin(request)) return NextResponse.json({ error: { code: 'FORBIDDEN' } }, { status: 403, headers: privateHeaders });
  const input = resolveRatingFlagSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: { code: 'INVALID_DECISION' } }, { status: 400, headers: privateHeaders });
  try {
    await resolveRatingFlag(operator.id, input.data);
    return NextResponse.json({ flags: await listRatingFlags() }, { headers: privateHeaders });
  } catch (error) {
    return ratingFailure(error);
  }
}
