import { NextRequest, NextResponse } from 'next/server';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { readBuyerActionEventsConfig } from '@/modules/buyer-action-events/config';
import {
  assembleFeedbackSummary,
  getSellerFeedbackSummary,
  isBuyerActionTrackingActive,
} from '@/modules/seller-feedback/application/seller-feedback-summary';
import { getOwnedSeller } from '@/modules/sellers/application/get-owned-seller';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: NextRequest): Promise<Response> {
  let user;
  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    user = await resolveCurrentUser(token);
  } catch {
    console.error('Seller feedback summary auth resolution failed');
    return NextResponse.json(
      { error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось проверить вход.' } },
      { status: 503, headers: noStore },
    );
  }

  if (!user) {
    return NextResponse.json(
      { error: { code: 'AUTH_REQUIRED', message: 'Войдите, чтобы посмотреть сводку.' } },
      { status: 401, headers: noStore },
    );
  }

  try {
    const seller = await getOwnedSeller(user.id);
    if (!seller) {
      const config = readBuyerActionEventsConfig();
      const summary = assembleFeedbackSummary({
        now: new Date(),
        trackingActive: isBuyerActionTrackingActive(config),
        locations: [],
        actionRows: [],
        outcomeRows: [],
      });
      return NextResponse.json({ summary }, { status: 200, headers: noStore });
    }
    const summary = await getSellerFeedbackSummary(
      seller.id,
      seller.locations.map((loc) => ({ id: loc.id, name: loc.name })),
    );
    return NextResponse.json({ summary }, { status: 200, headers: noStore });
  } catch {
    console.error('Seller feedback summary loading failed');
    return NextResponse.json(
      { error: { code: 'FEEDBACK_SUMMARY_UNAVAILABLE', message: 'Не удалось загрузить сводку.' } },
      { status: 503, headers: noStore },
    );
  }
}
