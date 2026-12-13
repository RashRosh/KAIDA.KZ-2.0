import { NextResponse, type NextRequest } from 'next/server';
import { listCatalogCategories } from '@/modules/moderation/application/operator-catalog';
import { noStore, notFound, operatorOf, unavailable } from '../../_operator';

export const runtime = 'nodejs';

// operator-free-title-catalog: every catalog category, for the «Добавить новый товар в каталог» form.
export async function GET(request: NextRequest): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  try {
    return NextResponse.json({ categories: await listCatalogCategories() }, { status: 200, headers: noStore });
  } catch {
    console.error('Operator catalog categories loading failed');
    return unavailable();
  }
}
