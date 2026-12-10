import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiLocale } from '@/i18n/config';
import { SellerRequiredError } from '@/modules/seller-input/contracts/seller-change-set.contract';
import { proposeTextDraftsPublish } from '@/modules/seller-text-input/application/apply-seller-text-input';
import {
  draftPublishBodySchema,
  DraftPublishInvalidError,
  DraftPublishLocationMissingError,
  DraftPublishStaleError,
  TextInputReviewUnavailableError,
} from '@/modules/seller-text-input/contracts/seller-text-input.contract';
import { jsonError, noStore, sellerUser } from '../../../../cards/_shared';

export const runtime = 'nodejs';

export async function POST(request: NextRequest, context: { params: Promise<{ inputId: string }> }): Promise<Response> {
  const user = await sellerUser(request);
  if (user instanceof Response) return user;
  const inputId = z.uuid().safeParse((await context.params).inputId);
  if (!inputId.success) return jsonError('INVALID_INPUT_ID', 'Укажите корректный идентификатор списка.', 400);
  const body = draftPublishBodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError('INVALID_DRAFT_PUBLISH_BODY', 'Выберите от 1 до 50 разных черновиков.', 400);

  try {
    const locale = apiLocale(request.nextUrl.searchParams.get('locale'));
    const changeSet = await proposeTextDraftsPublish(user.id, inputId.data, body.data, { locale });
    return NextResponse.json({ changeSet }, { status: 201, headers: noStore });
  } catch (error) {
    if (error instanceof TextInputReviewUnavailableError) return jsonError(error.code, error.message, 404);
    if (error instanceof DraftPublishInvalidError) return jsonError(error.code, error.message, 422);
    if (error instanceof DraftPublishLocationMissingError || error instanceof DraftPublishStaleError || error instanceof SellerRequiredError) {
      return jsonError(error.code, error.message, 409);
    }
    console.error('Seller text draft publication proposal failed');
    return jsonError('DRAFT_PUBLISH_UNAVAILABLE', 'Не удалось подготовить публикацию. Попробуйте ещё раз.', 503);
  }
}
