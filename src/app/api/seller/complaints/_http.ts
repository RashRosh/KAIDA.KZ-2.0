import { NextResponse, type NextRequest } from 'next/server';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { getOwnedSeller } from '@/modules/sellers/application/get-owned-seller';
import { SellerRatingError } from '@/modules/seller-rating/contracts/seller-rating.contract';

export const noStore = { 'Cache-Control': 'private, no-store' };
export const fail = (code: string, status: number) => NextResponse.json({ error: { code } }, { status, headers: noStore });

// seller-rating §3.4: only a signed-in seller, and only their own seller account.
export async function sellerOf(request: NextRequest): Promise<{ sellerId: string } | Response> {
  try {
    const user = await resolveCurrentUser(request.cookies.get(SESSION_COOKIE_NAME)?.value);
    if (!user) return fail('AUTH_REQUIRED', 401);
    const seller = await getOwnedSeller(user.id);
    if (!seller) return fail('NOT_FOUND', 404);
    return { sellerId: seller.id };
  } catch {
    console.error('Seller complaints auth resolution failed');
    return fail('AUTH_UNAVAILABLE', 503);
  }
}

export function ratingFailure(error: unknown) {
  if (error instanceof SellerRatingError) return fail(error.code, error.status);
  console.error('Seller rating operation failed');
  return fail('RATING_UNAVAILABLE', 503);
}
