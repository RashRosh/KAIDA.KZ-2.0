import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { loadReportContext } from '@/modules/moderation/application/offer-reports';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { consumePublicRateLimit } from '@/modules/perimeter/public-rate-limit';
import { missing, privateHeaders, reportFailure } from '../../../reports/_http';
export const runtime='nodejs';
export async function GET(request:NextRequest,context:{params:Promise<{id:string}>}) {
  if(!reportsEnabled()) return missing();
  const rateLimit = consumePublicRateLimit(request, 'report-context-get');
  if (!rateLimit.allowed) {
    if (rateLimit.status === 429) {
      return NextResponse.json(
        { error: { code: 'RATE_LIMITED' } },
        { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      );
    }
    return NextResponse.json({ error: { code: 'REPORT_UNAVAILABLE' } }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const id=z.uuid().safeParse((await context.params).id);
  if(!id.success) return missing();
  try {
    const result=await loadReportContext(id.data,request.nextUrl.searchParams.get('locale')==='kk'?'kk':'ru');
    // Match the buyer's existing Offer-page boundary: other points, including switched-off ones, stay private.
    const evidence={...result.evidence,points:result.evidence.points.filter(p=>p.offerId===id.data)};
    return result.available ? NextResponse.json({evidence},{headers:privateHeaders}) : missing();
  } catch(error) {return reportFailure(error);}
}
