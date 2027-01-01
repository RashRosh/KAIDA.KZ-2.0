import { NextRequest, NextResponse } from 'next/server';
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/config';
import { requestPointContactCode } from '@/modules/locations/details/point-details.application';
import { pointContactCodeRequestSchema } from '@/modules/locations/details/point-details.contract';
import { currentUserOr401, fail, noStore, pointErrorResponse } from '../_shared';

export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<Response> {
  const user = await currentUserOr401(request);
  if (user instanceof Response) return user;
  const parsed = pointContactCodeRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail('INVALID_PHONE', 'Введите корректный номер телефона.', 400);
  try {
    const locale = resolveLocale(
      request.cookies.get(LOCALE_COOKIE)?.value,
      request.headers.get('accept-language'),
    );
    const result = await requestPointContactCode(user.id, parsed.data.phone, {
      locale,
      channel: parsed.data.channel,
    });
    return NextResponse.json({ challenge: result.challenge, phoneE164: result.phoneE164, delivery: result.delivery }, { status: 201, headers: noStore });
  } catch (error) {
    return pointErrorResponse(error, 'Point contact code request');
  }
}
