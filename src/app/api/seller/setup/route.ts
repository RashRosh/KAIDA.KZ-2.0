import { NextRequest, NextResponse } from 'next/server';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isPilotSellerAllowed } from '@/modules/sellers/application/pilot-seller-access';
import { SellerAlreadyExistsError, setupSeller, setupSaveSchema } from '@/modules/sellers/application/setup-seller';
import { AddressDirectoryEntryNotFoundError } from '@/modules/address-directory/application/address-directory-errors';
import { MarketNotFoundError } from '@/modules/locations/market/market-errors';
import { sameOrigin } from '@/modules/perimeter/same-origin';

import { pointErrorResponse } from '@/app/api/seller/points/_shared';
import { InvalidPointPhoneError } from '@/modules/locations/details/point-details.contract';
import { TelegramContactError } from '@/modules/sellers/telegram-contact/telegram-contact.contract';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest): Promise<Response> {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'FORBIDDEN' } }, { status: 403, headers: noStore });
  }
  let user;
  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    user = await resolveCurrentUser(token);
  } catch {
    console.error('Seller setup current user resolution failed');
    return NextResponse.json(
      { error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось проверить вход.' } },
      { status: 503, headers: noStore },
    );
  }

  if (!user) {
    return NextResponse.json(
      { error: { code: 'AUTH_REQUIRED', message: 'Войдите, чтобы настроить продавца.' } },
      { status: 401, headers: noStore },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = setupSaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'INVALID_SELLER_SETUP', message: 'Проверьте данные продавца и точки.' } },
      { status: 400, headers: noStore },
    );
  }

  try {
    const allowed = await isPilotSellerAllowed(user);
    if (!allowed) {
      return NextResponse.json(
        { error: { code: 'PILOT_SELLER_INVITE_ONLY', message: 'Кабинет продавца открыт по приглашению в пилот KAIDA.' } },
        { status: 403, headers: noStore },
      );
    }
    const { details, ...seller } = await setupSeller(user.id, parsed.data);
    const { location, clientRequestId } = parsed.data;
    const enhanced = details || location.geo !== undefined || location.clientRequestId || clientRequestId;
    return NextResponse.json({ seller, ...(enhanced ? { location: seller.locations[0], details } : {}) }, { status: 201, headers: noStore });
  } catch (error) {
    if (error instanceof InvalidPointPhoneError || error instanceof TelegramContactError) {
      return pointErrorResponse(error, 'Location save');
    }
    if (error instanceof SellerAlreadyExistsError) {
      return NextResponse.json(
        { error: { code: 'SELLER_ALREADY_EXISTS', message: error.message } },
        { status: 409, headers: noStore },
      );
    }
    if (error instanceof AddressDirectoryEntryNotFoundError || error instanceof MarketNotFoundError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: 409, headers: noStore },
      );
    }
    console.error('Seller setup failed');
    return NextResponse.json(
      { error: { code: 'SELLER_UNAVAILABLE', message: 'Не удалось загрузить или сохранить данные продавца.' } },
      { status: 503, headers: noStore },
    );
  }
}
