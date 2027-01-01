import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  KAIDA_ICON_ALIASES,
  KAIDA_ICON_NAMES,
  KaidaIcon,
  resolveKaidaIconName,
  type KaidaIconName,
} from '../../src/app/_components/KaidaIcon';
import { BuyerScreen } from '../../src/app/(buyer)/_ui/buyer-ui';
import { SEARCH_ICON_NAMES, SearchIcon, type SearchIconName } from '../../src/app/(buyer)/_ui/SearchIcon';
import { SELLER_ICON_NAMES, SellerIcon, type SellerIconName } from '../../src/app/seller/_kaida/SellerIcon';
import { Nav as SellerNav } from '../../src/app/seller/_kaida/SellerNav';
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

describe('Unified Semantic Icon Registry (KaidaIcon) & Track C vocabulary (§05)', () => {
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

  const wave1SemanticIcons: readonly KaidaIconName[] = [
    'storefront', 'price-list', 'archive-box', 'flag', 'document', 'switch-role',
    'chart', 'sparkles', 'help-circle', 'globe', 'bell', 'download', 'message-circle', 'arrow-left',
  ];

  it('renders every KAIDA_ICON_NAMES entry with 24×24, stroke 2, round caps/joins, aria-hidden, and focusable=false', () => {
    expect(new Set(KAIDA_ICON_NAMES).size).toBe(KAIDA_ICON_NAMES.length);
    for (const name of KAIDA_ICON_NAMES) {
      const html = renderToStaticMarkup(createElement(KaidaIcon, { name }));
      expect(html, `KaidaIcon:${name}`).toContain('viewBox="0 0 24 24"');
      expect(html, `KaidaIcon:${name}`).toContain('stroke-width="2"');
      expect(html, `KaidaIcon:${name}`).toContain('stroke-linecap="round"');
      expect(html, `KaidaIcon:${name}`).toContain('stroke-linejoin="round"');
      expect(html, `KaidaIcon:${name}`).toContain('aria-hidden="true"');
      expect(html, `KaidaIcon:${name}`).toContain('focusable="false"');
      expect(html, `KaidaIcon:${name}`).toMatch(/<(path|circle|rect)\b/);
    }
  });

  it('keeps all existing SearchIconName icons plus Wave 1 semantic icons', () => {
    expect([...SEARCH_ICON_NAMES]).toEqual(expect.arrayContaining([...expectedSearchIcons, ...wave1SemanticIcons]));
    for (const name of SEARCH_ICON_NAMES) {
      const html = renderToStaticMarkup(createElement(SearchIcon, { name }));
      expect(html, `SearchIcon:${name}`).toContain('viewBox="0 0 24 24"');
      expect(html, `SearchIcon:${name}`).toContain('stroke-width="2"');
      expect(html, `SearchIcon:${name}`).toContain('stroke-linecap="round"');
      expect(html, `SearchIcon:${name}`).toContain('stroke-linejoin="round"');
      expect(html, `SearchIcon:${name}`).toContain('aria-hidden="true"');
      expect(html, `SearchIcon:${name}`).toContain('focusable="false"');
      expect(html, `SearchIcon:${name}`).toMatch(/<(path|circle|rect)\b/);
    }
  });

  it('keeps all existing SellerIconName icons plus Wave 1 semantic icons', () => {
    expect([...SELLER_ICON_NAMES]).toEqual(expect.arrayContaining([...expectedSellerIcons, ...wave1SemanticIcons]));
    for (const name of SELLER_ICON_NAMES) {
      const html = renderToStaticMarkup(createElement(SellerIcon, { name }));
      expect(html, `SellerIcon:${name}`).toContain('viewBox="0 0 24 24"');
      expect(html, `SellerIcon:${name}`).toContain('stroke-width="2"');
      expect(html, `SellerIcon:${name}`).toContain('stroke-linecap="round"');
      expect(html, `SellerIcon:${name}`).toContain('stroke-linejoin="round"');
      expect(html, `SellerIcon:${name}`).toContain('aria-hidden="true"');
      expect(html, `SellerIcon:${name}`).toContain('focusable="false"');
      expect(html, `SellerIcon:${name}`).toMatch(/<(path|circle|rect)\b/);
    }
  });

  it('renders identical SVG markup across SearchIcon, SellerIcon, and KaidaIcon for every shared name (0 divergences)', () => {
    const sellerSet = new Set<string>(SELLER_ICON_NAMES);
    const shared = SEARCH_ICON_NAMES.filter((name) => sellerSet.has(name));
    expect(shared).toEqual(expect.arrayContaining(['search', 'check', 'left', 'right', 'refresh', 'user']));
    expect(shared.length).toBeGreaterThanOrEqual(19);

    for (const name of shared) {
      const searchHtml = renderToStaticMarkup(createElement(SearchIcon, { name }));
      const sellerHtml = renderToStaticMarkup(createElement(SellerIcon, { name: name as SellerIconName }));
      const canonicalHtml = renderToStaticMarkup(createElement(KaidaIcon, { name }));
      expect(searchHtml, `SearchIcon vs SellerIcon for ${name}`).toBe(sellerHtml);
      expect(searchHtml, `SearchIcon vs KaidaIcon for ${name}`).toBe(canonicalHtml);
    }
  });

  it('enforces distinct SVG geometry for all mandated semantic disambiguations', () => {
    const svg = (name: KaidaIconName) => renderToStaticMarkup(createElement(KaidaIcon, { name }));
    const pairs: [KaidaIconName, KaidaIconName][] = [
      ['storefront', 'pin'],
      ['price-list', 'layers'],
      ['price-list', 'document'],
      ['price-list', 'list'],
      ['archive-box', 'clock'],
      ['flag', 'alert'],
      ['route', 'telegram'],
      ['pause', 'power'],
      ['document', 'list'],
      ['arrow-left', 'left'],
    ];
    for (const [a, b] of pairs) {
      expect(svg(a), `${a} must be visually distinct from ${b}`).not.toBe(svg(b));
    }
  });

  it('supports outline and filled heart states and resolves aliases cleanly', () => {
    const outline = renderToStaticMarkup(createElement(KaidaIcon, { name: 'heart', filled: false }));
    const filled = renderToStaticMarkup(createElement(KaidaIcon, { name: 'heart', filled: true }));
    expect(outline).toContain('fill="none"');
    expect(filled).toContain('fill="currentColor"');
    expect(renderToStaticMarkup(createElement(SearchIcon, { name: 'heart', filled: true }))).toBe(filled);

    for (const [alias, target] of Object.entries(KAIDA_ICON_ALIASES)) {
      expect(resolveKaidaIconName(alias), `alias:${alias}`).toBe(target);
      expect(KAIDA_ICON_NAMES).toContain(target);
    }
    expect(resolveKaidaIconName('storefront')).toBe('storefront');
    expect(resolveKaidaIconName('non-existent-icon')).toBeNull();
  });

  it('documents all 73 distinct legacy and current icon keys in docs/product/ICON_REGISTRY.md', () => {
    const kaidaCss = readCss('src', 'app', 'seller', 'kaida.css');
    const kaidaAppCss = readCss('src', 'app', 'seller', 'kaida-app.css');
    const cssKaida = [...new Set([...kaidaCss.matchAll(/\.kaida\s+\.i-([a-z0-9-]+)\{/g)].map((m) => m[1]!))];
    const cssKaidaApp = [...new Set([...kaidaAppCss.matchAll(/\.kaida\s+(?:\.ic)?\.i-([a-z0-9-]+)\s*\{/g)].map((m) => m[1]!))];
    const baseline73 = [...new Set([...expectedSearchIcons, ...expectedSellerIcons, ...cssKaida, ...cssKaidaApp])].sort();
    expect(baseline73.length).toBe(73);

    const registryDoc = readCss('docs', 'product', 'ICON_REGISTRY.md');
    const missing = baseline73.filter((key) => !registryDoc.includes(`| \`${key}\` |`));
    expect(missing).toEqual([]);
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
  it('defines control border, opaque popover, form spacing rhythm, ASTAP desktop tokens, and mobile-safe scrollbar-gutter in globals.css', () => {
    const globals = readCss('src', 'app', 'globals.css');
    expect(globals).toContain('--line-control: #7B8798;');
    expect(globals).toContain('--surface-popover: #ffffff;');
    expect(globals).toContain('--form-label-gap: 6px;');
    expect(globals).toContain('--form-hint-gap: 4px;');
    expect(globals).toContain('--form-field-gap: 20px;');
    expect(globals).toContain('--form-section-gap: 28px;');
    expect(globals).toContain('--astap-brand: #9900CC;');
    expect(globals).toContain('--astap-action: #9900CC;');
    expect(globals).toContain('--astap-canvas: #F3F5F8;');
    expect(globals).toContain('--astap-surface: #FFFFFF;');
    expect(globals).toContain('--desktop-buyer-max: 1360px;');
    expect(globals).toContain('--desktop-buyer-wide: 1440px;');
    expect(globals).toContain('--desktop-seller-max: 1240px;');
    expect(globals).toContain('--desktop-sidebar-w: 232px;');
    expect(globals).toContain('--desktop-topbar-h: 56px;');
    expect(globals).toContain('background: var(--astap-canvas);');
    expect(globals).toContain('html { scrollbar-gutter: auto; }');
    expect(globals).toMatch(/@media\s*\(min-width:\s*1024px\)\s*\{\s*html\s*\{\s*scrollbar-gutter:\s*stable;\s*\}/);
  });

  it('uses --line-control for inputs, opaque popover surface, 44px language buttons, 2-column split, desktop dialogs & sidebar in seller CSS', () => {
    const appCss = readCss('src', 'app', 'seller', 'kaida-app.css');
    const sellerScreen = readCss('src', 'app', 'seller', '_kaida', 'seller-screen.module.css');

    expect(appCss).toContain('.kaida .inp{border-color:var(--line-control)}');
    expect(appCss).toContain('--surface-popover: #ffffff;');
    expect(appCss).toContain('.kaida .lang-row button{');
    expect(appCss).toContain('min-height:44px');
    expect(appCss).toContain('0.875rem');
    expect(appCss).toContain('.kaida .kaida-desktop-split');
    expect(appCss).toContain('.kaida .kaida-desktop-side-sticky');
    expect(appCss).toContain('max-width:480px;');
    expect(appCss).toContain('overflow:visible;');

    expect(sellerScreen).toContain('border:1px solid var(--line-control)');
    expect(sellerScreen).toContain('background:var(--surface-popover, #ffffff)');
    expect(sellerScreen).toContain('.desktopSplit');
    expect(sellerScreen).toContain('.desktopSideSticky');
    expect(sellerScreen).toContain('grid-template-columns: 204px minmax(0, 1fr);');
    expect(sellerScreen).toContain('grid-template-columns: var(--desktop-sidebar-w, 232px) minmax(0, 1fr);');
    expect(sellerScreen).toContain('max-width: 1600px;');
  });

  it('preserves mobile bottom nav with safe-area-inset-bottom and adds D-Desk-1 desktop Top Bar in buyer-nav.module.css', () => {
    const buyerNav = readCss('src', 'app', '(buyer)', '_ui', 'buyer-nav.module.css');
    expect(buyerNav).toContain('env(safe-area-inset-bottom)');
    expect(buyerNav).toContain('order: 99;');
    expect(buyerNav).toContain('@media (min-width: 1024px)');
    expect(buyerNav).toContain('order: 0;');
    expect(buyerNav).toContain('--desktop-buyer-wide, 1440px');
    expect(buyerNav).toContain('--desktop-buyer-max, 1360px');
    expect(buyerNav).toContain('--buyer-single-field-max, 640px');
    expect(buyerNav).toContain('prefers-reduced-motion: reduce');
  });

  it('renders BuyerScreen navigation before main content in DOM (WCAG 2.4.3) with ASTAP wordmark and RU/KK seller role link', async () => {
    const ruHtml = await renderWithLocale(
      'ru',
      createElement(
        BuyerScreen,
        { section: 'search' } as Parameters<typeof BuyerScreen>[0],
        createElement('main', { className: 'body' }, 'PageBody'),
      ),
    );
    const kkHtml = await renderWithLocale(
      'kk',
      createElement(
        BuyerScreen,
        { section: 'nearby' } as Parameters<typeof BuyerScreen>[0],
        createElement('main', { className: 'body' }, 'PageBody'),
      ),
    );

    const navIndex = ruHtml.indexOf('<nav ');
    const mainIndex = ruHtml.indexOf('<main ');
    expect(navIndex).toBeGreaterThan(-1);
    expect(mainIndex).toBeGreaterThan(navIndex);
    expect(ruHtml).toContain('data-brand-wordmark="astap"');
    expect(ruHtml).toContain('data-testid="buyer-topbar-seller"');
    expect(ruHtml).toContain('Кабинет продавца');
    expect(kkHtml).toContain('Сатушы кабинеті');
  });

  it('renders SellerNav desktop sidebar brand mark and RU/KK buyer mode link while preserving mobile 5-item nav', async () => {
    const ruHtml = await renderWithLocale('ru', createElement(SellerNav, { active: 'showcase' }));
    const kkHtml = await renderWithLocale('kk', createElement(SellerNav, { active: 'points' }));

    expect(ruHtml).toContain('data-part="sidebar-brand"');
    expect(ruHtml).toContain('data-brand-variant="tile"');
    expect(ruHtml).toContain('Кабинет');
    expect(ruHtml).toContain('data-testid="seller-sidebar-buyer-mode"');
    expect(ruHtml).toContain('href="/"');
    expect(ruHtml).toContain('Режим покупателя');
    expect(kkHtml).toContain('Сатып алушы режимі');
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
