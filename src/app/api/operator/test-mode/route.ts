import { NextResponse, type NextRequest } from 'next/server';
import { hasAdminActionCsrfHeader, setAdminTestMode } from '@/modules/admin/application/admin-rbac.service';
import { buildTestModeCookie } from '@/modules/admin/config/admin-rbac.config';
import { testModeBodySchema } from '@/modules/admin/contracts/admin-rbac.contract';
import { loadIdentityConfig } from '@/modules/identity/config/identity.config';
import { adminOf, forbidden, notFound, privateNoStore, sameOrigin, unavailable } from '../_operator';

export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<Response> {
  const admin = await adminOf(request);
  if (admin === 'unavailable') return unavailable();
  if (!admin) return notFound();
  if (!sameOrigin(request) || !hasAdminActionCsrfHeader(request)) {
    return forbidden();
  }

  const parsed = testModeBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'INVALID_REQUEST', message: 'Укажите enabled: true или false.' } },
      { status: 400, headers: privateNoStore },
    );
  }

  try {
    const result = await setAdminTestMode(admin, parsed.data.enabled);
    const config = loadIdentityConfig();
    const response = NextResponse.json(result, { status: 200, headers: privateNoStore });
    response.cookies.set(buildTestModeCookie(parsed.data.enabled, config.cookieSecure));
    return response;
  } catch {
    console.error('Admin test mode toggle failed');
    return unavailable();
  }
}
