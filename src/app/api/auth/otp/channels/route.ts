import { NextResponse } from 'next/server';
import { readOtpChannelsCapabilities } from '@/modules/identity/delivery/otp-delivery.config';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(): Promise<Response> {
  const channels = readOtpChannelsCapabilities(process.env);
  if (!channels) {
    return NextResponse.json(
      { error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось проверить способы входа.' } },
      { status: 503, headers: noStore },
    );
  }
  return NextResponse.json(channels, { status: 200, headers: noStore });
}
