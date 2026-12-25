import { NextRequest, NextResponse } from 'next/server';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { releaseUnattachedPhoto } from '@/modules/media/application/release-photo';
import { photoIdSchema } from '@/modules/media/contracts/photo.contract';
import { sameOrigin } from '@/modules/perimeter/same-origin';
import { isPilotSellerAllowed } from '@/modules/sellers/application/pilot-seller-access';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'no-store' };

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'FORBIDDEN' } }, { status: 403, headers: noStore });
  }
  let user;
  try {
    user = await resolveCurrentUser(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  } catch {
    console.error('Photo release current user resolution failed');
    return NextResponse.json({ error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось проверить вход.' } }, { status: 503, headers: noStore });
  }
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH_REQUIRED', message: 'Войдите, чтобы управлять фото.' } }, { status: 401, headers: noStore });
  }
  try {
    if (!(await isPilotSellerAllowed(user))) {
      return NextResponse.json(
        { error: { code: 'PILOT_SELLER_INVITE_ONLY', message: 'Кабинет продавца открыт по приглашению в пилот KAIDA.' } },
        { status: 403, headers: noStore },
      );
    }
  } catch {
    console.error('Photo release pilot seller allowlist check failed');
    return NextResponse.json({ error: { code: 'PHOTO_RELEASE_UNAVAILABLE', message: 'Не удалось освободить фото.' } }, { status: 503, headers: noStore });
  }

  const parsedId = photoIdSchema.safeParse((await context.params).id);
  if (!parsedId.success) {
    return NextResponse.json({ error: { code: 'INVALID_PHOTO_ID', message: 'Некорректный идентификатор фото.' } }, { status: 400, headers: noStore });
  }

  try {
    const released = await releaseUnattachedPhoto(user.id, parsedId.data);
    return NextResponse.json({ released }, { status: 200, headers: noStore });
  } catch {
    console.error('Photo release failed');
    return NextResponse.json({ error: { code: 'PHOTO_RELEASE_UNAVAILABLE', message: 'Не удалось освободить фото.' } }, { status: 503, headers: noStore });
  }
}
