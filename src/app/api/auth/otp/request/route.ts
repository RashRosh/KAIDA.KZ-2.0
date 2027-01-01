import { NextRequest, NextResponse } from 'next/server';
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/config';
import { requestOtp } from '@/modules/identity/application/request-otp';
import { AuthError, requestOtpBodySchema } from '@/modules/identity/contracts/auth.contract';
import { resolveOtpDelivery } from '@/modules/identity/delivery/otp-delivery.config';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';
import { sameOrigin } from '@/modules/perimeter/same-origin';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest): Promise<Response> {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'FORBIDDEN' } }, { status: 403, headers: noStore });
  }
  const body = await request.json().catch(() => null);
  const parsed = requestOtpBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'INVALID_PHONE', message: 'Введите корректный номер телефона.' } }, { status: 400, headers: noStore });
  }

  try {
    const delivery = resolveOtpDelivery({ channel: parsed.data.channel });
    const locale = resolveLocale(
      request.cookies.get(LOCALE_COOKIE)?.value,
      request.headers.get('accept-language'),
    );
    const result = await requestOtp(
      { phone: parsed.data.phone, sourceIp: request.headers.get('x-kaida-client-ip') ?? undefined, locale },
      { delivery },
    );
    const support = result.delivery.mode === 'telegram' ? getSupportTelegramFromEnv() : null;
    return NextResponse.json({
      challenge: { id: result.challenge.id, expiresAt: result.challenge.expiresAt.toISOString() },
      delivery: result.delivery,
      retryAfterSeconds: result.retryAfterSeconds,
      ...(support ? { support: { handle: support.handle, url: support.url } } : {}),
    }, { status: 201, headers: noStore });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: { code: error.code, message: error.message, ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }), ...(error.preservesCurrentCode ? { preservesCurrentCode: true } : {}) } }, {
        status: error.status,
        headers: { ...noStore, ...(error.retryAfterSeconds === undefined ? {} : { 'Retry-After': String(error.retryAfterSeconds) }) },
      });
    }
    console.error('Auth OTP request failed');
    return NextResponse.json({ error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось выполнить вход. Попробуйте ещё раз.' } }, { status: 503, headers: noStore });
  }
}
