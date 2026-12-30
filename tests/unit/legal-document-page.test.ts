import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { getLegalDocument } from '../../src/modules/legal/legal-documents';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import { formatLegalEffectiveDate, LegalDocumentPage } from '../../src/app/(buyer)/_legal/LegalDocumentPage';
import { resolveLegalBackAction } from '../../src/app/(buyer)/_legal/LegalBackButton';

describe('LegalDocumentPage date caption, TOC, and sticky layout (§35)', () => {
  it('renders clean date caption without stray colon in RU and KK', () => {
    const ruDoc = getLegalDocument('privacy', 'ru');
    const kkDoc = getLegalDocument('privacy', 'kk');

    expect(formatLegalEffectiveDate(ruDoc)).toBe('Редакция от 19.12.2026');
    expect(formatLegalEffectiveDate(ruDoc)).not.toContain('Редакция от:');
    expect(formatLegalEffectiveDate(kkDoc)).toBe('19.12.2026 ж. редакция');
    expect(formatLegalEffectiveDate(kkDoc)).not.toContain(':');
  });

  for (const kind of ['privacy', 'terms'] as const) {
    for (const locale of ['ru', 'kk'] as const) {
      it(`renders anchor TOC matching every numbered section without adding a <nav> landmark (${kind}, ${locale})`, () => {
        const doc = getLegalDocument(kind, locale);
        const html = renderToStaticMarkup(
          createElement(LegalDocumentPage, {
            document: doc,
            supportTelegram: null,
            supportWhatsapp: null,
          }),
        );

        expect(html).toContain('data-testid="legal-toc"');
        expect(html).not.toMatch(/<nav[\s>]/i);
        expect(html).toContain(formatLegalEffectiveDate(doc));
        expect(html).not.toContain('Редакция от:');

        for (const section of doc.sections) {
          const anchor = `legal-${kind}-${section.id}`;
          expect(html).toContain(`href="#${anchor}"`);
          expect(html).toContain(`id="${anchor}"`);
        }
      });
    }
  }

  it('defines desktop sticky TOC layout (>=1024px) and scroll-margin-top for anchor targets', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'app', '(buyer)', '_legal', 'legal-page.module.css'),
      'utf8',
    );
    expect(css).toContain('scroll-margin-top:');
    expect(css).toMatch(/@media\s*\(min-width:\s*1024px\)/);
    expect(css).toContain('position: sticky');
  });
});

describe('LegalBackButton return-path resolution (§35)', () => {
  it('uses browser history back when same-origin back entry exists', () => {
    expect(
      resolveLegalBackAction({
        hasSameOriginBack: true,
        hasLiveOpener: false,
        search: '',
        hasAuthPhoneDraft: true,
      }),
    ).toBe('history-back');
  });

  it('closes the new tab gracefully when opened with a live opener', () => {
    expect(
      resolveLegalBackAction({
        hasSameOriginBack: false,
        hasLiveOpener: true,
        search: '',
        hasAuthPhoneDraft: false,
      }),
    ).toBe('close-tab');
  });

  it('returns to /login when coming from login or when a saved login phone draft exists', () => {
    expect(
      resolveLegalBackAction({
        hasSameOriginBack: false,
        hasLiveOpener: false,
        search: '?from=login',
        hasAuthPhoneDraft: false,
      }),
    ).toBe('push-login');
    expect(
      resolveLegalBackAction({
        hasSameOriginBack: false,
        hasLiveOpener: false,
        search: '',
        hasAuthPhoneDraft: true,
      }),
    ).toBe('push-login');
  });

  it('falls back to /more for direct visits without history, opener, or login draft', () => {
    expect(
      resolveLegalBackAction({
        hasSameOriginBack: false,
        hasLiveOpener: false,
        search: '',
        hasAuthPhoneDraft: false,
      }),
    ).toBe('fallback-more');
  });
});
