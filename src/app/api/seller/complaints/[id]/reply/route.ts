import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { replyToComplaint } from '@/modules/seller-rating/application/seller-complaints';
import { sellerReplySchema } from '@/modules/seller-rating/contracts/seller-rating.contract';
import { sameOrigin } from '../../../../reports/_http';
import { fail, noStore, ratingFailure, sellerOf } from '../../_http';

export const runtime = 'nodejs';

// seller-rating §3.4: «Исправил карточку» or «Не согласен», once, within 72 hours.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!reportsEnabled()) return fail('NOT_FOUND', 404);
  if (!sameOrigin(request)) return fail('FORBIDDEN', 403);
  const seller = await sellerOf(request);
  if (seller instanceof Response) return seller;
  const id = z.uuid().safeParse((await context.params).id);
  if (!id.success) return fail('NOT_FOUND', 404);
  const input = sellerReplySchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return fail('INVALID_REPLY', 400);
  try {
    return NextResponse.json(await replyToComplaint(seller.sellerId, id.data, input.data), { headers: noStore });
  } catch (error) {
    return ratingFailure(error);
  }
}
