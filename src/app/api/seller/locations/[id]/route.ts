import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveCurrentUser } from '../../../../../modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '../../../../../modules/identity/session/session-cookie';
import { LocationNotFoundError } from '../../../../../modules/locations/application/location-errors';
import { updateOwnedLocation } from '../../../../../modules/locations/application/update-owned-location';
import { locationSaveSchema } from '../../../../../modules/locations/contracts/location.contract';
import { AddressDirectoryEntryNotFoundError } from '../../../../../modules/address-directory/application/address-directory-errors';
import { MarketNotFoundError } from '../../../../../modules/locations/market/market-errors';
import { sameOrigin } from '../../../../../modules/perimeter/same-origin';

import { pointErrorResponse } from '@/app/api/seller/points/_shared';
import { InvalidPointPhoneError } from '@/modules/locations/details/point-details.contract';
import { TelegramContactError } from '@/modules/sellers/telegram-contact/telegram-contact.contract';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'no-store' };
const locationIdSchema = z.string().uuid();

export async function PUT(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'FORBIDDEN' } }, { status: 403, headers: noStore });
  }
  let user;
  try {
    user = await resolveCurrentUser(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  } catch {
    console.error('Location update current user resolution failed');
    return NextResponse.json({ error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось проверить вход.' } }, { status: 503, headers: noStore });
  }
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH_REQUIRED', message: 'Войдите, чтобы изменить торговую точку.' } }, { status: 401, headers: noStore });
  }

  const parsedId = locationIdSchema.safeParse((await context.params).id);
  if (!parsedId.success) {
    return NextResponse.json({ error: { code: 'LOCATION_NOT_FOUND', message: 'Точка не найдена.' } }, { status: 404, headers: noStore });
  }
  const body = await request.json().catch(() => null);
  const parsed = locationSaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'INVALID_LOCATION', message: 'Проверьте данные торговой точки.' } }, { status: 400, headers: noStore });
  }

  try {
    const { details, ...location } = await updateOwnedLocation(user.id, parsedId.data, parsed.data);
    return NextResponse.json({ location, details }, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof InvalidPointPhoneError || error instanceof TelegramContactError) {
      return pointErrorResponse(error, 'Location save');
    }
    if (error instanceof LocationNotFoundError) {
      return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 404, headers: noStore });
    }
    if (error instanceof AddressDirectoryEntryNotFoundError || error instanceof MarketNotFoundError) {
      return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 409, headers: noStore });
    }
    console.error('Location update failed');
    return NextResponse.json({ error: { code: 'LOCATION_UNAVAILABLE', message: 'Не удалось изменить торговую точку.' } }, { status: 503, headers: noStore });
  }
}
