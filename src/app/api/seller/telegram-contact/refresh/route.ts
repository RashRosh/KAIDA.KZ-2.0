import { NextRequest, NextResponse } from 'next/server';
import { refreshTelegramContact } from '@/modules/sellers/telegram-contact/telegram-contact.application';
import { currentUserOr401, noStore } from '../../points/_shared';
import { telegramContactErrorResponse } from '../_shared';

export const runtime = 'nodejs';

// seller-tg-contact §4.4: «Обновить сейчас» — re-checks the username by the stable Telegram id (at most once a minute).
export async function POST(request: NextRequest): Promise<Response> {
  const user = await currentUserOr401(request);
  if (user instanceof Response) return user;
  try {
    return NextResponse.json({ telegram: await refreshTelegramContact(user.id) }, { headers: noStore });
  } catch (error) {
    return telegramContactErrorResponse(error, 'Telegram contact refresh');
  }
}
