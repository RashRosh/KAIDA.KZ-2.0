import { NextResponse } from 'next/server';
import { ReportError } from '@/modules/moderation/contracts/report.contract';
export { sameOrigin } from '@/modules/perimeter/same-origin';
export const privateHeaders={'Cache-Control':'private, no-store'};
export const missing=()=>NextResponse.json({error:{code:'NOT_FOUND'}},{status:404,headers:privateHeaders});
export function reportFailure(error:unknown) {
  if(error instanceof ReportError) return NextResponse.json({error:{code:error.code}},{status:error.status,headers:privateHeaders});
  console.error('Report operation failed'); // Never log private text or the request body.
  return NextResponse.json({error:{code:'REPORT_UNAVAILABLE'}},{status:503,headers:privateHeaders});
}
