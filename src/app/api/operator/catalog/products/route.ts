import { NextResponse, type NextRequest } from 'next/server';
import { createCatalogProduct } from '@/modules/moderation/application/operator-catalog';
import { OperatorCardNotFoundError } from '@/modules/moderation/contracts/moderation.contract';
import {
  catalogProductCreateBodySchema,
  CatalogCategoryNotFoundError,
  DuplicateCatalogProductError,
} from '@/modules/moderation/contracts/operator-catalog.contract';
import { forbidden, noStore, notFound, operatorOf, sameOrigin, unavailable } from '../../_operator';

export const runtime = 'nodejs';

// operator-free-title-catalog: a new catalog Product added by the operator, optionally linked to a card at once.
export async function POST(request: NextRequest): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  if (!sameOrigin(request)) return forbidden();
  const body = catalogProductCreateBodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: { code: 'INVALID_CATALOG_PRODUCT', message: 'Проверьте название, категорию и алиасы.' } }, { status: 400, headers: noStore });
  }
  try {
    return NextResponse.json(await createCatalogProduct(operator.id, body.data), { status: 201, headers: noStore });
  } catch (error) {
    if (error instanceof DuplicateCatalogProductError) {
      return NextResponse.json({ error: { code: error.code, message: error.message, existingProduct: error.existingProduct } }, { status: 409, headers: noStore });
    }
    if (error instanceof CatalogCategoryNotFoundError) {
      return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 400, headers: noStore });
    }
    if (error instanceof OperatorCardNotFoundError) return notFound();
    console.error('Operator catalog product creation failed');
    return unavailable();
  }
}
