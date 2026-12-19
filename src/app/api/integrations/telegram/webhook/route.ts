import { NextRequest, NextResponse } from 'next/server';
import { readOtpDeliveryConfig, verifyTelegramWebhookSecret } from '@/modules/identity/delivery/otp-delivery.config';
import { handleTelegramWebhookUpdate } from '@/modules/identity/delivery/telegram-webhook';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest): Promise<Response> {
  const config = readOtpDeliveryConfig(process.env);
  if (!config.ok || config.mode !== 'telegram') {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Не найдено.' } }, { status: 404, headers: noStore });
  }

  const secretHeader = request.headers.get('x-telegram-bot-api-secret-token');
  if (!verifyTelegramWebhookSecret(secretHeader, config.webhookSecret)) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } }, { status: 401, headers: noStore });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: { code: 'INVALID_UPDATE', message: 'Invalid update.' } }, { status: 400, headers: noStore });
  }

  try {
    const result = await handleTelegramWebhookUpdate(body, {
      telegramConfig: {
        botToken: config.botToken,
        apiBaseUrl: config.apiBaseUrl,
      },
    });
    return NextResponse.json({ ok: result.status === 200 }, { status: result.status, headers: noStore });
  } catch {
    console.error('Telegram webhook processing failed');
    return NextResponse.json({ error: { code: 'WEBHOOK_UNAVAILABLE', message: 'Service unavailable.' } }, { status: 503, headers: noStore });
  }
}
