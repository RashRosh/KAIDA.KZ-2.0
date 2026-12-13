import { NextResponse, type NextRequest } from 'next/server';
import { searchCatalogProducts } from '@/modules/moderation/application/operator-catalog';
import { catalogSearchQuerySchema } from '@/modules/moderation/contracts/operator-catalog.contract';
import { noStore, notFound, operatorOf, unavailable } from '../../_operator';

export const runtime = 'nodejs';

// operator-free-title-catalog: search the existing catalog to link a free-title card.
export async function GET(request: NextRequest): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  const query = catalogSearchQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!query.success) return NextResponse.json({ error: { code: 'INVALID_QUERY', message: 'Введите название товара.' } }, { status: 400, headers: noStore });
  try {
    return NextResponse.json({ products: await searchCatalogProducts(query.data.q) }, { status: 200, headers: noStore });
  } catch {
    console.error('Operator catalog search failed');
    return unavailable();
  }
}
