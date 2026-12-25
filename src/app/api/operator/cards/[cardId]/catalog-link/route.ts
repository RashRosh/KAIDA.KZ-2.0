import { NextResponse, type NextRequest } from 'next/server';
import { linkCardToCatalog, unlinkCardFromCatalog } from '@/modules/moderation/application/operator-catalog';
import { cardIdSchema, OperatorCardNotFoundError } from '@/modules/moderation/contracts/moderation.contract';
import { catalogLinkBodySchema, CatalogProductNotFoundError } from '@/modules/moderation/contracts/operator-catalog.contract';
import { forbidden, noStore, notFound, operatorOf, sameOrigin, unavailable } from '../../../_operator';

export const runtime = 'nodejs';

// operator-free-title-catalog: POST links every point of the card to a catalog Product, DELETE unlinks (both idempotent).
// Only offers.product_id changes; the Seller's title and price stay.
export async function POST(request: NextRequest, context: { params: Promise<{ cardId: string }> }): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  if (!sameOrigin(request)) return forbidden();
  const cardId = cardIdSchema.safeParse((await context.params).cardId);
  if (!cardId.success) return notFound();
  const body = catalogLinkBodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: { code: 'INVALID_CATALOG_LINK', message: 'Выберите товар каталога.' } }, { status: 400, headers: noStore });
  try {
    return NextResponse.json({ card: await linkCardToCatalog(operator.id, cardId.data, body.data.productId) }, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof OperatorCardNotFoundError || error instanceof CatalogProductNotFoundError) return notFound();
    console.error('Operator catalog link failed');
    return unavailable();
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ cardId: string }> }): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  if (!sameOrigin(request)) return forbidden();
  const cardId = cardIdSchema.safeParse((await context.params).cardId);
  if (!cardId.success) return notFound();
  try {
    return NextResponse.json({ card: await unlinkCardFromCatalog(operator.id, cardId.data) }, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof OperatorCardNotFoundError) return notFound();
    console.error('Operator catalog unlink failed');
    return unavailable();
  }
}
