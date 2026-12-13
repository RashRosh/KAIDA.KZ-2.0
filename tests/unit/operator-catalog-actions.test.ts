import { describe, expect, it } from 'vitest';
import {
  catalogLinkBodySchema,
  catalogProductCreateBodySchema,
  catalogSearchQuerySchema,
} from '../../src/modules/moderation/contracts/operator-catalog.contract';
import { feedQuerySchema } from '../../src/modules/moderation/contracts/moderation.contract';

// operator-free-title-catalog §2 «Данные и инварианты»: RU name required, KK optional (PO decision «А»), aliases cleaned.

const CARD = '11111111-1111-4111-8111-111111111111';

describe('operator catalog product body', () => {
  it('requires a Russian name of 2–80 characters after trim', () => {
    expect(catalogProductCreateBodySchema.safeParse({ categoryCode: 'FRUITS' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: '   ', categoryCode: 'FRUITS' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: ' я ', categoryCode: 'FRUITS' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'я'.repeat(81), categoryCode: 'FRUITS' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.parse({ nameRu: '  Курага  ', categoryCode: 'FRUITS' }).nameRu).toBe('Курага');
    expect(catalogProductCreateBodySchema.parse({ nameRu: 'я'.repeat(80), categoryCode: 'FRUITS' }).nameRu).toHaveLength(80);
  });

  it('keeps the Kazakh name optional: empty, spaces and null mean no Kazakh name', () => {
    for (const nameKk of [undefined, null, '', '   ']) {
      expect(catalogProductCreateBodySchema.parse({ nameRu: 'Курага', nameKk, categoryCode: 'FRUITS' }).nameKk).toBeNull();
    }
    expect(catalogProductCreateBodySchema.parse({ nameRu: 'Курага', nameKk: ' Кептірілген өрік ', categoryCode: 'FRUITS' }).nameKk)
      .toBe('Кептірілген өрік');
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', nameKk: 'ө', categoryCode: 'FRUITS' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', nameKk: 'ө'.repeat(81), categoryCode: 'FRUITS' }).success).toBe(false);
  });

  it('requires a category code', () => {
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: '' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: 'not a code' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.parse({ nameRu: 'Курага', categoryCode: 'DRIED_FRUITS' }).categoryCode).toBe('DRIED_FRUITS');
  });

  it('trims aliases, drops empty ones, duplicates and the product names themselves', () => {
    const body = catalogProductCreateBodySchema.parse({
      nameRu: 'Курага',
      nameKk: 'Өрік',
      categoryCode: 'FRUITS',
      aliases: ['  урюк ', 'Урюк', '', '   ', 'курага', 'ӨРІК', 'сушёный абрикос', 'сушеный абрикос'],
    });
    expect(body.aliases).toEqual(['урюк', 'сушёный абрикос']);
    expect(catalogProductCreateBodySchema.parse({ nameRu: 'Курага', categoryCode: 'FRUITS' }).aliases).toEqual([]);
  });

  it('enforces alias bounds: at most 10 entries, each 2–80 characters', () => {
    const eleven = Array.from({ length: 11 }, (_, index) => `алиас ${index}`);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: 'FRUITS', aliases: eleven }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: 'FRUITS', aliases: eleven.slice(0, 10) }).success).toBe(true);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: 'FRUITS', aliases: ['у'] }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: 'FRUITS', aliases: ['у'.repeat(81)] }).success).toBe(false);
  });

  it('accepts an optional card to link and rejects unknown fields', () => {
    expect(catalogProductCreateBodySchema.parse({ nameRu: 'Курага', categoryCode: 'FRUITS', linkCardId: CARD }).linkCardId).toBe(CARD);
    expect(catalogProductCreateBodySchema.parse({ nameRu: 'Курага', categoryCode: 'FRUITS' }).linkCardId).toBeNull();
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: 'FRUITS', linkCardId: 'x' }).success).toBe(false);
    expect(catalogProductCreateBodySchema.safeParse({ nameRu: 'Курага', categoryCode: 'FRUITS', kbProductId: 'KAIDA-P0001' }).success).toBe(false);
  });
});

describe('operator catalog link, search and feed tab', () => {
  it('links only to a product id', () => {
    expect(catalogLinkBodySchema.parse({ productId: CARD })).toEqual({ productId: CARD });
    expect(catalogLinkBodySchema.safeParse({ productId: 'курага' }).success).toBe(false);
    expect(catalogLinkBodySchema.safeParse({}).success).toBe(false);
  });

  it('searches with a trimmed query of 1–80 characters', () => {
    expect(catalogSearchQuerySchema.parse({ q: '  кур ' }).q).toBe('кур');
    expect(catalogSearchQuerySchema.safeParse({ q: '   ' }).success).toBe(false);
    expect(catalogSearchQuerySchema.safeParse({ q: 'я'.repeat(81) }).success).toBe(false);
  });

  it('accepts the free-title feed tab', () => {
    expect(feedQuerySchema.parse({ tab: 'free_title' }).tab).toBe('free_title');
    expect(feedQuerySchema.parse({}).tab).toBe('new');
    expect(feedQuerySchema.safeParse({ tab: 'catalog' }).success).toBe(false);
  });
});
