import { NextResponse, type NextRequest } from 'next/server';
import { listAdminRolesAndAudit } from '@/modules/admin/application/admin-rbac.service';
import { AdminRbacError } from '@/modules/admin/contracts/admin-rbac.contract';
import { adminOf, notFound, privateNoStore, unavailable } from '../_operator';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<Response> {
  const admin = await adminOf(request);
  if (admin === 'unavailable') return unavailable();
  if (!admin) return notFound();

  try {
    const payload = await listAdminRolesAndAudit(admin);
    return NextResponse.json(payload, { status: 200, headers: privateNoStore });
  } catch (error) {
    if (error instanceof AdminRbacError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: privateNoStore },
      );
    }
    console.error('Operator roles listing failed');
    return unavailable();
  }
}
