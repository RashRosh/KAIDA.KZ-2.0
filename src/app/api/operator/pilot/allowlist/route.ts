import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listRecentOperatorManualOtpEvents } from '@/modules/identity/delivery/telegram-otp.repository';
import { InvalidPhoneError } from '@/modules/identity/phone/normalize-phone';
import {
  addPilotSellerAllowlistEntry,
  listPilotSellerAllowlist,
  removePilotSellerAllowlistEntry,
} from '@/modules/sellers/application/pilot-seller-access';
import {
  readPilotSellerAllowlistMode,
  readPilotSellerEnvPhones,
} from '@/modules/sellers/config/pilot-seller-allowlist.config';
import { forbidden, noStore, notFound, operatorOf, sameOrigin, unavailable } from '../../_operator';

export const runtime = 'nodejs';

const addSchema = z.object({
  phone: z.string().min(1).max(64),
  note: z.string().max(200).optional(),
}).strict();

const removeSchema = z.object({
  phone: z.string().min(1).max(64),
}).strict();

export async function GET(request: NextRequest): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();

  try {
    const [entries, recentManualOtpEvents] = await Promise.all([
      listPilotSellerAllowlist(),
      listRecentOperatorManualOtpEvents(undefined, 20),
    ]);
    return NextResponse.json({
      mode: readPilotSellerAllowlistMode(),
      envPhones: [...readPilotSellerEnvPhones()].sort(),
      entries: entries.map((entry) => ({
        phoneE164: entry.phoneE164,
        note: entry.note,
        createdAt: entry.createdAt.toISOString(),
      })),
      recentManualOtpEvents: recentManualOtpEvents.map((event) => ({
        id: event.id,
        targetPhoneE164: event.targetPhoneE164,
        purpose: event.purpose,
        reason: event.reason,
        createdAt: event.createdAt.toISOString(),
      })),
    }, { status: 200, headers: noStore });
  } catch {
    console.error('Operator pilot allowlist fetch failed');
    return unavailable();
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  if (!sameOrigin(request)) return forbidden();

  const parsed = addSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'INVALID_REQUEST', message: 'Введите корректный номер телефона и примечание (до 200 символов).' } },
      { status: 400, headers: noStore },
    );
  }

  try {
    const entry = await addPilotSellerAllowlistEntry({
      phone: parsed.data.phone,
      note: parsed.data.note,
      addedByUserId: operator.id,
    });
    return NextResponse.json({
      entry: {
        phoneE164: entry.phoneE164,
        note: entry.note,
        createdAt: entry.createdAt.toISOString(),
      },
    }, { status: 201, headers: noStore });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return NextResponse.json(
        { error: { code: 'INVALID_PHONE', message: 'Введите корректный казахстанский номер телефона (+7…).' } },
        { status: 400, headers: noStore },
      );
    }
    console.error('Operator pilot allowlist add failed');
    return unavailable();
  }
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  if (!sameOrigin(request)) return forbidden();

  const parsed = removeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'INVALID_PHONE', message: 'Введите корректный номер телефона.' } },
      { status: 400, headers: noStore },
    );
  }

  try {
    const result = await removePilotSellerAllowlistEntry(parsed.data.phone);
    return NextResponse.json(result, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return NextResponse.json(
        { error: { code: 'INVALID_PHONE', message: 'Введите корректный казахстанский номер телефона (+7…).' } },
        { status: 400, headers: noStore },
      );
    }
    console.error('Operator pilot allowlist delete failed');
    return unavailable();
  }
}
