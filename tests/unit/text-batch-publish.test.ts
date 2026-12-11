import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { draftSelection, textDraftPublishReturn } from '../../src/app/seller/_components/SellerTextInputReview';
import { draftPublishBodySchema } from '../../src/modules/seller-text-input/contracts/seller-text-input.contract';

describe('draft publication request', () => {
  it('accepts one through fifty distinct UUIDs', () => {
    const draftIds = Array.from({ length: 51 }, () => randomUUID());
    expect(draftPublishBodySchema.safeParse({ draftIds: draftIds.slice(0, 1) }).success).toBe(true);
    expect(draftPublishBodySchema.safeParse({ draftIds: draftIds.slice(0, 50) }).success).toBe(true);
    expect(draftPublishBodySchema.safeParse({ draftIds }).success).toBe(false);
  });

  it('rejects empty, duplicate and malformed selections', () => {
    const id = randomUUID();
    for (const draftIds of [[], [id, id], ['bad-id']]) {
      expect(draftPublishBodySchema.safeParse({ draftIds }).success).toBe(false);
    }
    expect(draftPublishBodySchema.safeParse({ draftIds: [id], extra: true }).success).toBe(false);
  });
});

describe('draft selection in the review', () => {
  const ready = { missing: [], choices: undefined, locationId: 'point', uncertain: false };

  it('selects ready drafts by default and leaves uncertain drafts available for manual selection', () => {
    expect(draftSelection(ready)).toBe('selected');
    expect(draftSelection({ ...ready, uncertain: true })).toBe('unselected');
  });

  it('excludes missing fields, unresolved prices and submissions without a point', () => {
    expect(draftSelection({ ...ready, missing: ['showcase.fieldName'] })).toBe('unavailable');
    expect(draftSelection({ ...ready, choices: ['250', '300'] })).toBe('unavailable');
    expect(draftSelection({ ...ready, locationId: null })).toBe('unavailable');
  });

  it('returns to review if drafts, held lines or availability remain', () => {
    const review = '/seller/text-input/review?input=example';
    expect(textDraftPublishReturn('example', 2, 1, 0, 0).get('back')).toBe(review);
    expect(textDraftPublishReturn('example', 1, 1, 1, 0).get('back')).toBe(review);
    expect(textDraftPublishReturn('example', 1, 1, 0, 1).get('back')).toBe(review);
    const done = textDraftPublishReturn('example', 1, 1, 0, 0);
    expect(done.get('back')).toBe('/seller');
    expect(done.get('review')).toBe(review);
  });
});
