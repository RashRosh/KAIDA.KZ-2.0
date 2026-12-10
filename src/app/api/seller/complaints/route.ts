import { NextResponse, type NextRequest } from 'next/server';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { listSellerComplaints } from '@/modules/seller-rating/application/seller-complaints';
import { fail, noStore, ratingFailure, sellerOf } from './_http';

export const runtime = 'nodejs';

// seller-rating §3.4/§3.7: the seller's complaints from verified buyers and the seller's own rating.
export async function GET(request: NextRequest) {
  if (!reportsEnabled()) return fail('NOT_FOUND', 404);
  const seller = await sellerOf(request);
  if (seller instanceof Response) return seller;
  try {
    return NextResponse.json(await listSellerComplaints(seller.sellerId), { headers: noStore });
  } catch (error) {
    return ratingFailure(error);
  }
}
