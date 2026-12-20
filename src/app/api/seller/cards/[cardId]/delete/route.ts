import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { CardRemovedByOperatorError } from '@/modules/moderation/contracts/moderation.contract';
import { CardNotArchivedError, deleteArchivedCard } from '@/modules/offers/application/delete-archived-card';
import { OfferChangedError, OfferNotFoundError, SellerRequiredError } from '@/modules/seller-input/contracts/seller-change-set.contract';
import { jsonError, noStore, sellerUser } from '../../_shared';

export const runtime = 'nodejs';

// seller-archive §4.5 / §6: «Удалить» an archived card after the confirmation dialog. Exactly the archived switched-on
// points are deleted (soft, D-1 = A); switched-off points stay. A repeat returns 200 with the same outcome.
const bodySchema = z.object({
  expectedRevisions: z.record(z.uuid(), z.number().int().positive()).refine((value) => Object.keys(value).length > 0 && Object.keys(value).length <= 500),
}).strict();

export async function POST(request: NextRequest, context: { params: Promise<{ cardId: string }> }): Promise<Response> {
  const user = await sellerUser(request);
  if (user instanceof Response) return user;
  const cardId = z.uuid().safeParse((await context.params).cardId);
  if (!cardId.success) return jsonError('INVALID_CARD_ID', 'Некорректный идентификатор карточки.', 400);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('INVALID_DELETE_INPUT', 'Обновите архив и попробуйте снова.', 400);
  try {
    const outcome = await deleteArchivedCard(user.id, cardId.data, parsed.data);
    return NextResponse.json(outcome, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof SellerRequiredError) return jsonError(error.code, error.message, 403);
    if (error instanceof OfferNotFoundError) return jsonError(error.code, error.message, 404);
    if (error instanceof CardNotArchivedError || error instanceof CardRemovedByOperatorError || error instanceof OfferChangedError) {
      return jsonError(error.code, error.message, 409);
    }
    console.error('Seller archived card deletion failed');
    return jsonError('SELLER_INPUT_UNAVAILABLE', 'Не удалось удалить карточку.', 503);
  }
}
