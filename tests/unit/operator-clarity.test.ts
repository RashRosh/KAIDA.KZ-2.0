import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OperatorCardView } from '../../src/modules/moderation/contracts/moderation.contract';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import {
  formatAffectedPoints,
  formatMarkSeenScope,
  formatRemovalSellerPreview,
} from '../../src/app/operator/_components/OperatorApp';
import {
  CatalogSection,
  findExactCatalogMatch,
  formatCatalogLinkPreview,
  validateCatalogCreate,
} from '../../src/app/operator/_components/OperatorCatalog';
import {
  RATING_EXCLUSION_IMPACT,
  REPORT_COMPARE_HEADERS,
  REPORT_NOTE_METADATA,
} from '../../src/app/operator/reports/OperatorReports';
import {
  formatRatingFlagImpact,
  formatRatingFlagSummary,
} from '../../src/app/operator/reports/RatingFlags';
import {
  validateAllowlistPhoneInput,
  validateManualOtpInput,
} from '../../src/app/operator/pilot-access/OperatorPilotAccess';

describe('OperatorApp mark-seen scope, removal preview, and desktop split (§42)', () => {
  it('states exact loaded and total scope instead of ambiguous «всё» when more pages exist', () => {
    const partial = formatMarkSeenScope(30, 45, true);
    expect(partial.buttonLabel).toContain('30 из 45');
    expect(partial.buttonLabel).toContain('45');
    expect(partial.scopeHint).toContain('30 из 45');
    expect(partial.scopeHint).toContain('не загруженные страницы');

    const full = formatMarkSeenScope(12, 12, false);
    expect(full.buttonLabel).toBe('Отметить просмотренными (12 из 12)');
    expect(full.scopeHint).toContain('12 из 12');
  });

  it('formats Russian pluralization for affected points and builds seller-visible removal preview', () => {
    expect(formatAffectedPoints(1)).toBe('1 точка');
    expect(formatAffectedPoints(2)).toBe('2 точки');
    expect(formatAffectedPoints(5)).toBe('5 точек');
    expect(formatAffectedPoints(11)).toBe('11 точек');
    expect(formatAffectedPoints(21)).toBe('21 точка');

    const preview = formatRemovalSellerPreview('photo_mismatch', 'На фото другой товар', 3);
    expect(preview.sellerStatus).toBe('Снято оператором · Фото не соответствует товару');
    expect(preview.scopeLine).toContain('3 точки');
    expect(preview.commentLine).toBe('Комментарий продавцу: На фото другой товар');
  });

  it('provides desktop (>=1024px) split layout styles in operator-catalog.module.css', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'app', 'operator', '_components', 'operator-catalog.module.css'),
      'utf8',
    );
    expect(css).toMatch(/@media\s*\(min-width:\s*1024px\)/);
    expect(css).toContain('grid-template-columns');
  });
});

describe('OperatorCatalog clarity and duplicate prevention (§42)', () => {
  const freeTitleCard: OperatorCardView = {
    cardId: '11111111-1111-4111-8111-111111111111',
    title: 'Курага отборная',
    packLabel: null,
    sellerComment: null,
    photoIds: [],
    sellerPhone: '+7 700 ··· 01',
    points: [],
    removal: null,
    inCatalog: false,
    productId: null,
    productName: null,
    catalogDismissed: false,
  };

  it('separates «Привязать к существующему» vs «Создать новый товар» in rendered CatalogSection', () => {
    const html = renderToStaticMarkup(
      createElement(CatalogSection, {
        card: freeTitleCard,
        onCard: vi.fn(),
        onToast: vi.fn(),
      }),
    );
    expect(html).toContain('Привязать к существующему');
    expect(html).toContain('Создать новый товар');
    expect(html).toContain('data-testid="operator-catalog-link-group"');
    expect(html).toContain('data-testid="operator-catalog-create-group"');
  });

  it('replaces technical alias wording and previews link results clearly', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'app', 'operator', '_components', 'OperatorCatalog.tsx'),
      'utf8',
    );
    expect(src).toContain('Варианты названия · через запятую');
    expect(src).not.toContain('Алиасы через запятую');

    expect(formatCatalogLinkPreview('Курага отборная', 'Курага')).toContain('«Курага отборная»');
    expect(formatCatalogLinkPreview('Курага отборная', 'Курага')).toContain('«Курага»');
    expect(findExactCatalogMatch('  КУРАГА ', [{ id: '1', name: 'Курага' }])).toEqual({ id: '1', name: 'Курага' });

    const invalid = validateCatalogCreate({
      nameRu: 'Курага',
      nameKk: '',
      categoryCode: 'FRUITS',
      aliases: 'а',
    });
    expect(invalid.aliases).toContain('вариантов названия');
    expect(invalid.aliases).not.toContain('алиасов');
  });
});

describe('OperatorReports and RatingFlags clarity (§12, §42)', () => {
  it('uses stable «При жалобе» and «Сейчас» comparison headers', () => {
    expect(REPORT_COMPARE_HEADERS.snapshot).toBe('При жалобе');
    expect(REPORT_COMPARE_HEADERS.live).toBe('Сейчас');
  });

  it('names the recipient explicitly in note labels and includes PII prohibition', () => {
    expect(REPORT_NOTE_METADATA.seller.label).toContain('Пояснение для продавца');
    expect(REPORT_NOTE_METADATA.seller.hint).toContain('личные данные');
    expect(REPORT_NOTE_METADATA.internalRequired.label).toContain('Внутренняя заметка');
    expect(REPORT_NOTE_METADATA.internalRequired.hint).toContain('личные данные');
    expect(REPORT_NOTE_METADATA.ratingExclusion.label).toContain('Внутренняя заметка');
    expect(REPORT_NOTE_METADATA.ratingExclusion.hint).toContain('личные данные');
  });

  it('separates rating exclusion impact from card/showcase state before confirmation', () => {
    expect(RATING_EXCLUSION_IMPACT.changes).toContain('рейтинг');
    expect(RATING_EXCLUSION_IMPACT.unchanged).toContain('карточки на витрине');

    const flagImpact = formatRatingFlagImpact(5);
    expect(flagImpact.changes).toContain('5');
    expect(flagImpact.changes).toContain('рейтинг');
    expect(flagImpact.unchanged).toContain('карточки продавца');

    expect(formatRatingFlagSummary({ rating: { count: 0, matchedCount: 0, sharePercent: null, shown: false } })).toBe('Пока нет оценок');
    expect(formatRatingFlagSummary({ rating: { count: 3, matchedCount: 3, sharePercent: null, shown: false } })).toBe('Оценок пока мало: 3 из 5');
    expect(formatRatingFlagSummary({ rating: { count: 9, matchedCount: 6, sharePercent: 64, shown: true } })).toBe('Всё совпало у 64% · оценок: 9');
  });
});

describe('OperatorPilotAccess form validation (§12, §42)', () => {
  it('validates manual OTP phone and reason distinctly with zero secret exposure', () => {
    const bothEmpty = validateManualOtpInput('', '   ');
    expect(bothEmpty.phone).toBeTruthy();
    expect(bothEmpty.reason).toBeTruthy();

    const shortPhone = validateManualOtpInput('+7 700 123', 'Нет Telegram');
    expect(shortPhone.phone).toContain('10 цифр');
    expect(shortPhone.reason).toBeUndefined();

    expect(validateManualOtpInput('+7 700 123 45 67', 'Сбой доставки')).toEqual({});
  });

  it('validates allowlist phone distinctly for empty vs incomplete vs valid', () => {
    expect(validateAllowlistPhoneInput('')).toContain('Введите номер продавца');
    expect(validateAllowlistPhoneInput('+7 700')).toContain('10 цифр');
    expect(validateAllowlistPhoneInput('+7 700 123 45 67')).toBeNull();
  });
});
