import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  OperatorManualOtpError,
  revealOperatorManualOtp,
} from '@/modules/identity/application/operator-manual-otp';
import { forbidden, noStore, notFound, operatorOf, sameOrigin, unavailable } from '../../_operator';

export const runtime = 'nodejs';

const manualOtpSchema = z.object({
  phone: z.string().min(1).max(64),
  reason: z.string().min(1).max(200),
}).strict();

export async function POST(request: NextRequest): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  if (!sameOrigin(request)) return forbidden();

  const parsed = manualOtpSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'INVALID_REQUEST', message: 'Укажите номер телефона и причину выдачи кода.' } },
      { status: 400, headers: noStore },
    );
  }

  try {
    const revealed = await revealOperatorManualOtp({
      operatorUserId: operator.id,
      phone: parsed.data.phone,
      reason: parsed.data.reason,
    });
    return NextResponse.json({
      phoneE164: revealed.phoneE164,
      purpose: revealed.purpose,
      code: revealed.code,
      expiresAt: revealed.expiresAt.toISOString(),
    }, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof OperatorManualOtpError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: noStore },
      );
    }
    console.error('Operator manual OTP reveal failed');
    return unavailable();
  }
}
