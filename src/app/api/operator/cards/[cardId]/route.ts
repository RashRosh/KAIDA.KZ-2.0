import { NextResponse, type NextRequest } from 'next/server';
import { loadOperatorCard } from '@/modules/moderation/application/operator-post-check';
import { cardIdSchema, OperatorCardNotFoundError } from '@/modules/moderation/contracts/moderation.contract';
import { hasTestModeCookie, noStore, notFound, operatorOf, privateNoStore, unavailable } from '../../_operator';

export const runtime = 'nodejs';

export async function GET(request: NextRequest, context: { params: Promise<{ cardId: string }> }): Promise<Response> {
  const operator = await operatorOf(request);
  if (operator === 'unavailable') return unavailable();
  if (!operator) return notFound();
  const cardId = cardIdSchema.safeParse((await context.params).cardId);
  if (!cardId.success) return notFound();
  const includeTestMode = hasTestModeCookie(request);
  try {
    return NextResponse.json(
      { card: await loadOperatorCard(cardId.data, { includeTestMode }) },
      { status: 200, headers: includeTestMode ? privateNoStore : noStore },
    );
  } catch (error) {
    if (error instanceof OperatorCardNotFoundError) return notFound();
    console.error('Operator card loading failed');
    return unavailable();
  }
}
