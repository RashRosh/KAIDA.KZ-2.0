import { NextRequest, NextResponse } from 'next/server';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { createSellerChangeSet } from '@/modules/seller-input/application/create-seller-change-set';
import {
  LocationNotFoundError,
  ProductAmbiguousError,
  PhotoNotFoundError,
  ProductNotFoundError,
  SellerRequiredError,
  sellerChangeSetCreateBodySchema,
} from '@/modules/seller-input/contracts/seller-change-set.contract';
import { sameOrigin } from '@/modules/perimeter/same-origin';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest): Promise<Response> {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'FORBIDDEN' } }, { status: 403, headers: noStore });
  }
  let user;
  try {
    user = await resolveCurrentUser(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  } catch {
    console.error('Seller change set current user resolution failed');
    return NextResponse.json({ error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось проверить вход.' } }, { status: 503, headers: noStore });
  }
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH_REQUIRED', message: 'Войдите, чтобы добавить товар.' } }, { status: 401, headers: noStore });
  }

  const body = await request.json().catch(() => null);
  const parsed = sellerChangeSetCreateBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'INVALID_CHANGE_SET_INPUT', message: 'Проверьте товар, точку и цену.' } }, { status: 400, headers: noStore });
  }

  try {
    const changeSet = await createSellerChangeSet(user.id, parsed.data);
    return NextResponse.json({ changeSet }, { status: 201, headers: noStore });
  } catch (error) {
    if (error instanceof SellerRequiredError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 409, headers: noStore });
    if (error instanceof LocationNotFoundError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 404, headers: noStore });
    if (error instanceof PhotoNotFoundError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 422, headers: noStore });
    if (error instanceof ProductNotFoundError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 404, headers: noStore });
    if (error instanceof ProductAmbiguousError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 409, headers: noStore });
    console.error('Seller change set creation failed');
    return NextResponse.json({ error: { code: 'SELLER_INPUT_UNAVAILABLE', message: 'Не удалось сохранить изменение продавца.' } }, { status: 503, headers: noStore });
  }
}
