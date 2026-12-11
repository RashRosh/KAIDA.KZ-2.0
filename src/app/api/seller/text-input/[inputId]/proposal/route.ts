import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiLocale } from '@/i18n/config';
import { proposeTextUnified } from '@/modules/seller-text-input/application/apply-seller-text-input';
import {
  DraftPublishInvalidError,
  DraftPublishLocationMissingError,
  TextAvailabilityChangedError,
  TextInputReviewUnavailableError,
  TextPriceChangedError,
  TextPriceRejectedError,
  TextUnifiedConflictError,
  TextUnifiedDraftChangedError,
  textUnifiedProposalBodySchema,
  type TextUnifiedChangedRows,
} from '@/modules/seller-text-input/contracts/seller-text-input.contract';
import { jsonError, noStore, sellerUser } from '../../../cards/_shared';

export const runtime = 'nodejs';

export async function POST(request: NextRequest, context: { params: Promise<{ inputId: string }> }): Promise<Response> {
  const user = await sellerUser(request);
  if (user instanceof Response) return user;
  const inputId = z.uuid().safeParse((await context.params).inputId);
  if (!inputId.success) return jsonError('TEXT_INPUT_REVIEW_UNAVAILABLE', 'Разбор этого списка недоступен.', 404);
  const selection = textUnifiedProposalBodySchema.safeParse(await request.json().catch(() => null));
  if (!selection.success) return jsonError('INVALID_TEXT_PROPOSAL', 'Выберите позиции для проверки.', 400);
  const conflict = (error: Error & { code: string }, changed: TextUnifiedChangedRows) =>
    NextResponse.json({ error: { code: error.code, message: error.message }, changed }, { status: 409, headers: noStore });
  try {
    const result = await proposeTextUnified(user.id, inputId.data, selection.data, {
      locale: apiLocale(request.nextUrl.searchParams.get('locale')),
    });
    return NextResponse.json(result, { status: result.created ? 201 : 200, headers: noStore });
  } catch (error) {
    if (error instanceof TextInputReviewUnavailableError) return jsonError(error.code, error.message, 404);
    if (error instanceof DraftPublishInvalidError) return jsonError(error.code, error.message, 422);
    if (error instanceof DraftPublishLocationMissingError) return conflict(error, { drafts: selection.data.drafts });
    if (error instanceof TextUnifiedConflictError) return conflict(error, error.changed);
    if (error instanceof TextUnifiedDraftChangedError) return conflict(error, { drafts: error.draftIds });
    if (error instanceof TextPriceChangedError) return conflict(error, { held: error.changed });
    if (error instanceof TextPriceRejectedError) return conflict(error, { held: error.indexes });
    if (error instanceof TextAvailabilityChangedError) return conflict(error, { availability: error.changed });
    console.error('Seller text proposal failed');
    return jsonError('TEXT_PROPOSAL_FAILED', 'Не удалось подготовить изменения. Попробуйте ещё раз.', 503);
  }
}
