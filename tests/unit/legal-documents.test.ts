import { describe, expect, it } from 'vitest';
import {
  getLegalDocument,
  LEGAL_CONTACT_EMAIL,
  LEGAL_EFFECTIVE_DATE,
  type LegalDocumentKind,
} from '../../src/modules/legal/legal-documents';
import type { Locale } from '../../src/i18n/config';

describe('legal-documents server copy (O-LEGAL)', () => {
  const kinds: LegalDocumentKind[] = ['privacy', 'terms'];
  const locales: Locale[] = ['ru', 'kk'];

  it('exposes PO-approved contact email and effective date constants', () => {
    expect(LEGAL_CONTACT_EMAIL).toBe('propenza@gmail.com');
    expect(LEGAL_EFFECTIVE_DATE).toBe('19.12.2026');
  });

  for (const kind of kinds) {
    for (const locale of locales) {
      it(`renders complete ${kind} (${locale}) document with approved details and zero placeholders`, () => {
        const doc = getLegalDocument(kind, locale);
        expect(doc.title.trim()).not.toBe('');
        expect(doc.effectiveDate).toBe('19.12.2026');
        expect(doc.sections.length).toBe(7);
        expect(doc.crossLink.href).toBe(kind === 'privacy' ? '/terms' : '/privacy');
        expect(doc.contactEmail).toBe('propenza@gmail.com');

        const fullText = [
          doc.title,
          doc.effectiveLabel,
          doc.effectiveDate,
          ...doc.sections.flatMap((section) => [
            section.heading,
            ...(section.paragraphs ?? []),
            ...(section.bullets ?? []).map((b) => `${b.lead ?? ''} ${b.text}`),
            section.after ?? '',
          ]),
        ].join('\n');

        expect(fullText).not.toMatch(/ЗАПОЛНИТЬ|ТОЛТЫРАДЫ|\[TODO|example\.com/i);
        expect(fullText).toContain(
          locale === 'ru'
            ? 'Оператор сервиса KAIDA.KZ (частный пилотный проект, г. Алматы, Республика Казахстан)'
            : 'KAIDA.KZ сервисінің операторы (жеке пилоттық жоба, Алматы қ., Қазақстан Республикасы)',
        );
      });
    }
  }
});
