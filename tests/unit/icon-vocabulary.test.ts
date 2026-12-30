import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SEARCH_ICON_NAMES, SearchIcon, type SearchIconName } from '../../src/app/(buyer)/_ui/SearchIcon';
import { SELLER_ICON_NAMES, SellerIcon, type SellerIconName } from '../../src/app/seller/_kaida/SellerIcon';
import { Bar, DesktopSplit, Phone } from '../../src/app/seller/_kaida/ui';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import type { Locale } from '../../src/i18n/config';
import { loadDictionary } from '../../src/i18n/dictionaries';

const ROOT = process.cwd();
const readCss = (...segments: string[]) => readFileSync(join(ROOT, ...segments), 'utf8');

async function renderWithLocale(locale: Locale, node: React.ReactElement): Promise<string> {
  await loadDictionary('buyer', locale);
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale: locale } as Parameters<typeof I18nProvider>[0], node),
  );
}

describe('Track C unified icon vocabulary (§05)', () => {
  const expectedSearchIcons: readonly SearchIconName[] = [
    'search', 'pin', 'heart', 'more', 'phone', 'whatsapp', 'telegram', 'route', 'leaf',
    'alert', 'close', 'left', 'right', 'down', 'user', 'refresh', 'blocked', 'aim',
    'arrow', 'clock', 'calendar', 'check', 'flag', 'share', 'logout', 'external', 'sort',
  ];

  const expectedSellerIcons: readonly SellerIconName[] = [
    'grid', 'pin', 'more', 'plus', 'clock', 'check', 'checkCircle', 'pause', 'eyeOff',
    'shield', 'alert', 'list', 'right', 'down', 'leaf', 'refresh', 'pencil', 'tag',
    'user', 'layers', 'search', 'left', 'close', 'power', 'eye', 'mic', 'play', 'stop',
    'camera', 'image', 'telegram', 'whatsapp', 'logout', 'external', 'route', 'aim', 'link',
  ];

  it('keeps all existing SearchIconName icons and exports logout, external, sort, down', () => {
    expect([...SEARCH_ICON_NAMES]).toEqual(expect.arrayContaining([...expectedSearchIcons]));
    for (const name of expectedSearchIcons) {
      const html = renderToStaticMarkup(createElement(SearchIcon, { name }));
      expect(html, `SearchIcon:${name}`).toContain('viewBox="0 0 24 24"');
      expect(html, `SearchIcon:${name}`).toContain('stroke-width="2"');
      expect(html, `SearchIcon:${name}`).toContain('stroke-linecap="round"');
      expect(html, `SearchIcon:${name}`).toContain('stroke-linejoin="round"');
      expect(html, `SearchIcon:${name}`).toContain('aria-hidden="true"');
      expect(html, `SearchIcon:${name}`).toMatch(/<(path|circle|rect)\b/);
    }
  });

  it('keeps all existing SellerIconName icons and exports logout, external, route, aim, link', () => {
    expect([...SELLER_ICON_NAMES]).toEqual(expect.arrayContaining([...expectedSellerIcons]));
    for (const name of expectedSellerIcons) {
      const html = renderToStaticMarkup(createElement(SellerIcon, { name }));
      expect(html, `SellerIcon:${name}`).toContain('viewBox="0 0 24 24"');
      expect(html, `SellerIcon:${name}`).toContain('stroke-width="2"');
      expect(html, `SellerIcon:${name}`).toContain('stroke-linecap="round"');
      expect(html, `SellerIcon:${name}`).toContain('stroke-linejoin="round"');
      expect(html, `SellerIcon:${name}`).toContain('aria-hidden="true"');
      expect(html, `SellerIcon:${name}`).toMatch(/<(path|circle|rect)\b/);
    }
  });
});

describe('Track C Bar localization (UI-37-01) and desktop shell primitives (§38)', () => {
  it('uses locale-aware default back aria-label in RU and KK without hardcoded Russian', async () => {
    const ruHtml = await renderWithLocale('ru', createElement(Bar, { title: 'Точки', onBack: () => undefined }));
    const kkHtml = await renderWithLocale('kk', createElement(Bar, { title: 'Нүктелер', onBack: () => undefined }));
    const customHtml = await renderWithLocale('kk', createElement(Bar, { title: 'Нүктелер', backLabel: 'Витринаға', onBack: () => undefined }));

    expect(ruHtml).toContain('aria-label="Назад"');
    expect(kkHtml).toContain('aria-label="Артқа"');
    expect(kkHtml).not.toContain('aria-label="Назад"');
    expect(customHtml).toContain('aria-label="Витринаға"');
  });

  it('keeps Phone narrow by default and supports wide and split desktop layouts', () => {
    const narrowHtml = renderToStaticMarkup(createElement(Phone, null, 'Login'));
    const splitHtml = renderToStaticMarkup(createElement(Phone, { layout: 'split' }, 'Form'));
    const wideHtml = renderToStaticMarkup(createElement(Phone, { layout: 'wide' }, 'Results'));

    expect(narrowHtml).toContain('data-layout="narrow"');
    expect(narrowHtml).not.toContain('kaida-layout-split');
    expect(splitHtml).toContain('data-layout="split"');
    expect(splitHtml).toContain('kaida-layout-split');
    expect(wideHtml).toContain('data-layout="wide"');
    expect(wideHtml).toContain('kaida-layout-wide');
  });

  it('renders DesktopSplit with main + sticky side column and collapses cleanly when side is absent', () => {
    const splitHtml = renderToStaticMarkup(
      createElement(DesktopSplit, {
        main: createElement('div', null, 'Main'),
        side: createElement('div', null, 'Preview'),
        sideLabel: 'Предпросмотр',
      }),
    );
    expect(splitHtml).toContain('class="kaida-desktop-split"');
    expect(splitHtml).toContain('class="kaida-desktop-main"');
    expect(splitHtml).toContain('class="kaida-desktop-side kaida-desktop-side-sticky"');
    expect(splitHtml).toContain('aria-label="Предпросмотр"');

    const singleHtml = renderToStaticMarkup(
      createElement(DesktopSplit, { main: createElement('div', null, 'Only main') }),
    );
    expect(singleHtml).toContain('class="kaida-desktop-main"');
    expect(singleHtml).not.toContain('kaida-desktop-split');
  });
});

describe('Track C shared tokens, borders, touch targets, layering & desktop shell CSS (§03, §11, §36, §38)', () => {
  it('defines control border, opaque popover, form spacing rhythm, and mobile-safe scrollbar-gutter in globals.css', () => {
    const globals = readCss('src', 'app', 'globals.css');
    expect(globals).toContain('--line-control: #9073a0;');
    expect(globals).toContain('--surface-popover: #ffffff;');
    expect(globals).toContain('--form-label-gap: 6px;');
    expect(globals).toContain('--form-hint-gap: 4px;');
    expect(globals).toContain('--form-field-gap: 20px;');
    expect(globals).toContain('--form-section-gap: 28px;');
    expect(globals).toContain('html { scrollbar-gutter: auto; }');
    expect(globals).toMatch(/@media\s*\(min-width:\s*1024px\)\s*\{\s*html\s*\{\s*scrollbar-gutter:\s*stable both-edges;\s*\}/);
  });

  it('uses --line-control for inputs, opaque popover surface, 44px language buttons, and 2-column split in seller CSS', () => {
    const appCss = readCss('src', 'app', 'seller', 'kaida-app.css');
    const sellerScreen = readCss('src', 'app', 'seller', '_kaida', 'seller-screen.module.css');

    expect(appCss).toContain('.kaida .inp{border-color:var(--line-control)}');
    expect(appCss).toContain('--surface-popover: #ffffff;');
    expect(appCss).toContain('.kaida .lang-row button{');
    expect(appCss).toContain('min-height:44px');
    expect(appCss).toContain('0.875rem');
    expect(appCss).toContain('.kaida .kaida-desktop-split');
    expect(appCss).toContain('.kaida .kaida-desktop-side-sticky');

    expect(sellerScreen).toContain('border:1px solid var(--line-control)');
    expect(sellerScreen).toContain('background:var(--surface-popover, #ffffff)');
    expect(sellerScreen).toContain('.desktopSplit');
    expect(sellerScreen).toContain('.desktopSideSticky');
  });

  it('preserves mobile bottom nav with safe-area-inset-bottom and adds desktop top nav + results shell in buyer-nav.module.css', () => {
    const buyerNav = readCss('src', 'app', '(buyer)', '_ui', 'buyer-nav.module.css');
    expect(buyerNav).toContain('env(safe-area-inset-bottom)');
    expect(buyerNav).toContain('@media (min-width: 1024px)');
    expect(buyerNav).toContain('order: -1;');
    expect(buyerNav).toContain('--buyer-results-max, 880px');
    expect(buyerNav).toContain('--buyer-single-field-max, 640px');
    expect(buyerNav).toContain('prefers-reduced-motion: reduce');
  });
});

describe('Wave 2 desktop 2-column adoption across seller reference screens (§04, §13, §38)', () => {
  it('adopts Phone layout="split" and DesktopSplit on SellerShowcase with sticky summary + points overview', () => {
    const src = readCss('src', 'app', 'seller', '_components', 'SellerShowcase.tsx');
    expect(src).toContain("hasLocations ? 'split' : 'narrow'");
    expect(src).toContain('<DesktopSplit');
    expect(src).toContain('data-testid="showcase-points-overview"');
    expect(src).toContain('<SellerFeedbackSummaryBlock enabled={hasLocations} />');
  });

  it('adopts Phone layout="split" and read-only live preview on CardEditor with honest after-publication badge', () => {
    const src = readCss('src', 'app', 'seller', '_components', 'CardEditor.tsx');
    expect(src).toContain('<Phone layout="split">');
    expect(src).toContain('<DesktopSplit');
    expect(src).toContain('data-testid="card-live-preview"');
    expect(src).toContain("t('actuality.afterPublication')");
    expect(src).toContain('sideClassName={frame.desktopOnlySide}');
  });

  it('adopts Phone layout="split", live buyer-visibility summary, and aim/link SellerIcons on SellerTradingPoints', () => {
    const src = readCss('src', 'app', 'seller', '_components', 'SellerTradingPoints.tsx');
    expect(src).toContain('<Phone layout="split">');
    expect(src).toContain('<DesktopSplit');
    expect(src).toContain('data-testid="point-live-summary"');
    expect(src).toContain('<SellerIcon name="aim"');
    expect(src).toContain('<SellerIcon name="link"');
    expect(src).toContain('sideClassName={frame.desktopOnlySide}');
  });

  it('keeps desktop-only preview panels hidden below 1024px in seller-screen.module.css', () => {
    const css = readCss('src', 'app', 'seller', '_kaida', 'seller-screen.module.css');
    expect(css).toContain('.desktopOnlySide');
    expect(css).toContain('.desktopOnlyPanel');
    expect(css).toContain('.livePreviewBadge');
    expect(css).toContain('letter-spacing: var(--track-small)');
  });
});
