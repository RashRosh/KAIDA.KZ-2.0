import { NextResponse, type NextRequest } from 'next/server';
import { dismissCardCatalog, undismissCardCatalog } from '@/modules/moderation/application/operator-catalog';
import { cardIdSchema, OperatorCardNotFoundError } from '@/modules/moderation/contracts/moderation.contract';
import { forbidden, noStore, notFound, operatorOf, sameOrigin, unavailable } from '../../../_operator';

export const runtime = 'nodejs';

// operator-free-title-catalog: POST marks the card «Проверено, каталог не нужен», DELETE returns it to the
// «Вне каталога» queue (both idempotent).
async function handle(request: NextRequest, context: { params: Promise<{ cardId: string }> }, dismiss: boolean): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  if (!sameOrigin(request)) return forbidden();
  const cardId = cardIdSchema.safeParse((await context.params).cardId);
  if (!cardId.success) return notFound();
  try {
    const card = dismiss ? await dismissCardCatalog(operator.id, cardId.data) : await undismissCardCatalog(operator.id, cardId.data);
    return NextResponse.json({ card }, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof OperatorCardNotFoundError) return notFound();
    console.error('Operator catalog dismissal failed');
    return unavailable();
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ cardId: string }> }): Promise<Response> {
  return handle(request, context, true);
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ cardId: string }> }): Promise<Response> {
  return handle(request, context, false);
}
