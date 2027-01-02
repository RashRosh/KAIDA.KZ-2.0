import { NextResponse, type NextRequest } from 'next/server';
import { maskAdminPhone } from '@/modules/admin/config/admin-rbac.config';
import { adminOf, hasTestModeCookie, notFound, privateNoStore, unavailable } from '../_operator';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<Response> {
  const admin = await adminOf(request);
  if (admin === 'unavailable') return unavailable();
  if (!admin) return notFound();

  return NextResponse.json(
    {
      role: admin.role,
      source: admin.source,
      maskedPhone: maskAdminPhone(admin.user.phoneE164),
      testModeActive: hasTestModeCookie(request),
      stepUpFresh: admin.stepUpFresh,
      stepUpExpiresAt: admin.stepUpExpiresAt.toISOString(),
      stepUpMaxAgeSeconds: admin.stepUpMaxAgeSeconds,
    },
    { status: 200, headers: privateNoStore },
  );
}
