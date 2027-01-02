import { NextResponse, type NextRequest } from 'next/server';
import { revokeSuperuser } from '@/modules/admin/application/admin-rbac.service';
import { AdminRbacError, revokeSuperuserBodySchema } from '@/modules/admin/contracts/admin-rbac.contract';
import { adminOf, notFound, privateNoStore, requireOwnerStepUp, unavailable } from '../../_operator';

export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<Response> {
  const admin = await adminOf(request);
  if (admin === 'unavailable') return unavailable();
  if (!admin) return notFound();

  try {
    await requireOwnerStepUp(admin, request, { actionLabel: 'revoke_superuser' });
    const parsed = revokeSuperuserBodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'INVALID_REQUEST', message: 'Укажите пользователя или номер телефона для отзыва роли.' } },
        { status: 400, headers: privateNoStore },
      );
    }
    const role = await revokeSuperuser(admin, parsed.data);
    return NextResponse.json({ role }, { status: 200, headers: privateNoStore });
  } catch (error) {
    if (error instanceof AdminRbacError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: privateNoStore },
      );
    }
    console.error('Operator revoke superuser failed');
    return unavailable();
  }
}
