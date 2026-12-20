import { NextRequest, NextResponse } from 'next/server';
import { disconnectTelegramContact, readTelegramContact } from '@/modules/sellers/telegram-contact/telegram-contact.application';
import { currentUserOr401, noStore } from '../points/_shared';
import { telegramContactErrorResponse } from './_shared';

export const runtime = 'nodejs';

// seller-tg-contact §4.1/§4.4: the status of the Seller's bot-linked Telegram (never the Telegram id); a username last
// checked more than 24 h ago is re-checked on the way (D-3 = A).
export async function GET(request: NextRequest): Promise<Response> {
  const user = await currentUserOr401(request);
  if (user instanceof Response) return user;
  try {
    return NextResponse.json({ telegram: await readTelegramContact(user.id) }, { headers: noStore });
  } catch (error) {
    return telegramContactErrorResponse(error, 'Telegram contact read');
  }
}

// §4.3: disconnect; every point that showed this Telegram hides it.
export async function DELETE(request: NextRequest): Promise<Response> {
  const user = await currentUserOr401(request);
  if (user instanceof Response) return user;
  try {
    return NextResponse.json({ telegram: await disconnectTelegramContact(user.id) }, { headers: noStore });
  } catch (error) {
    return telegramContactErrorResponse(error, 'Telegram contact disconnect');
  }
}
