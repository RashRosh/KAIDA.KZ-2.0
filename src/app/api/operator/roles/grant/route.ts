import { NextResponse, type NextRequest } from 'next/server';
import { grantSuperuser } from '@/modules/admin/application/admin-rbac.service';
import { AdminRbacError, grantSuperuserBodySchema } from '@/modules/admin/contracts/admin-rbac.contract';
import { adminOf, notFound, privateNoStore, requireOwnerStepUp, unavailable } from '../../_operator';

export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<Response> {
  const admin = await adminOf(request);
  if (admin === 'unavailable') return unavailable();
  if (!admin) return notFound();

  try {
    await requireOwnerStepUp(admin, request, { actionLabel: 'grant_superuser' });
    const parsed = grantSuperuserBodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'INVALID_REQUEST', message: 'Введите корректный номер телефона и причину (до 240 символов).' } },
        { status: 400, headers: privateNoStore },
      );
    }
    const role = await grantSuperuser(admin, parsed.data);
    return NextResponse.json({ role }, { status: 200, headers: privateNoStore });
  } catch (error) {
    if (error instanceof AdminRbacError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: privateNoStore },
      );
    }
    console.error('Operator grant superuser failed');
    return unavailable();
  }
}
