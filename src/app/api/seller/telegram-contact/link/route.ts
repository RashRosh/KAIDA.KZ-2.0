import { NextRequest, NextResponse } from 'next/server';
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/config';
import { createTelegramContactLink } from '@/modules/sellers/telegram-contact/telegram-contact.application';
import { currentUserOr401, noStore } from '../../points/_shared';
import { telegramContactErrorResponse } from '../_shared';

export const runtime = 'nodejs';

// seller-tg-contact §4.1 step 2: a single-use 15-minute link to the KAIDA bot.
export async function POST(request: NextRequest): Promise<Response> {
  const user = await currentUserOr401(request);
  if (user instanceof Response) return user;
  try {
    const locale = resolveLocale(request.cookies.get(LOCALE_COOKIE)?.value, request.headers.get('accept-language'));
    return NextResponse.json({ link: await createTelegramContactLink(user.id, { locale }) }, { status: 201, headers: noStore });
  } catch (error) {
    return telegramContactErrorResponse(error, 'Telegram contact link');
  }
}
