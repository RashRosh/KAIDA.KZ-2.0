import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthModal } from '../../src/app/_components/AuthModal';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { loadDictionary } from '../../src/i18n/dictionaries';
import type { Locale } from '../../src/i18n/config';

const noop = () => undefined;

async function renderAuthModalServer(locale: Locale, open: boolean): Promise<string> {
  await loadDictionary('buyer', locale);
  const modal = createElement(AuthModal, { open, onClose: noop, onAuthenticated: noop });
  return renderToString(
    createElement(I18nProvider, { initialLocale: locale } as Parameters<typeof I18nProvider>[0], modal),
  );
}

describe('AuthModal SSR and hydration snapshot parity', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'document');
  });

  for (const locale of ['ru', 'kk'] as const) {
    it(`returns empty markup on SSR without DOM (${locale}, open=true and open=false)`, async () => {
      expect(typeof document).toBe('undefined');
      expect(await renderAuthModalServer(locale, true)).toBe('');
      expect(await renderAuthModalServer(locale, false)).toBe('');
    });

    it(`keeps the empty server snapshot even when document exists, preventing React #418 on initial hydration (${locale})`, async () => {
      Object.defineProperty(globalThis, 'document', {
        value: { body: { nodeType: 1 }, documentElement: { lang: locale } },
        configurable: true,
        writable: true,
      });

      expect(await renderAuthModalServer(locale, true)).toBe('');
      expect(await renderAuthModalServer(locale, false)).toBe('');
    });
  }
});
