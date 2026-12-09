import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { loadReport } from '@/modules/moderation/application/offer-reports';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { excludeComplaintFromRating } from '@/modules/seller-rating/application/operator-rating';
import { excludeAnswerSchema } from '@/modules/seller-rating/contracts/seller-rating.contract';
import { operatorOf, unavailable } from '../../../_operator';
import { missing, privateHeaders, reportFailure, sameOrigin } from '../../../../reports/_http';
import { ratingFailure } from '../../../../seller/complaints/_http';

export const runtime = 'nodejs';

// seller-rating §3.5: «Не учитывать в рейтинге» with a reason, recorded as an immutable exclusion.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!reportsEnabled()) return missing();
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return missing();
  if (!sameOrigin(request)) return NextResponse.json({ error: { code: 'FORBIDDEN' } }, { status: 403, headers: privateHeaders });
  const id = z.uuid().safeParse((await context.params).id);
  if (!id.success) return missing();
  const input = excludeAnswerSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: { code: 'INVALID_DECISION' } }, { status: 400, headers: privateHeaders });
  try {
    await excludeComplaintFromRating(operator.id, id.data, input.data.rationale);
  } catch (error) {
    return ratingFailure(error);
  }
  try {
    return NextResponse.json({ report: await loadReport(id.data) }, { headers: privateHeaders });
  } catch (error) {
    return reportFailure(error);
  }
}
