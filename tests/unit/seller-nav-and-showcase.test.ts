import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BuyerNav } from '../../src/app/(buyer)/_ui/buyer-ui';
import { KaidaIcon } from '../../src/app/_components/KaidaIcon';
import { Bar, type NavSection } from '../../src/app/seller/_kaida/ui';
import { Nav } from '../../src/app/seller/_kaida/SellerNav';
import { buildSellerAddHref, sellerAddMethodsForFlags } from '../../src/app/seller/_kaida/SellerNavContext';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import type { Locale } from '../../src/i18n/config';
import { loadDictionary } from '../../src/i18n/dictionaries';

const ROOT = process.cwd();
const readSource = (...segments: string[]) => readFileSync(join(ROOT, ...segments), 'utf8');

async function renderWithLocale(locale: Locale, node: React.ReactElement): Promise<string> {
  await loadDictionary('buyer', locale);
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale: locale } as Parameters<typeof I18nProvider>[0], node),
  );
}

describe('W-NMI-NAV: Seller 5-item navigation with central "+ Добавить" action', () => {
  it('renders 5 items in exact order in RU and KK with central button and storefront icon for Points', async () => {
    const ruHtml = await renderWithLocale('ru', createElement(Nav, { active: 'showcase' }));
    const kkHtml = await renderWithLocale('kk', createElement(Nav, { active: 'prices' }));

    const ruLabels = [...ruHtml.matchAll(/data-part="nav-label">([^<]+)</g)].map((m) => m[1]);
    expect(ruLabels).toEqual(['Витрина', 'Цены', 'Добавить', 'Точки', 'Профиль']);

    const kkLabels = [...kkHtml.matchAll(/data-part="nav-label">([^<]+)</g)].map((m) => m[1]);
    expect(kkLabels).toEqual(['Витрина', 'Бағалар', 'Қосу', 'Нүктелер', 'Профиль']);

    // Central action is a real button, never a link.
    expect(ruHtml).toMatch(/<button[^>]*type="button"[^>]*data-testid="nav-add-product"/);
    expect(ruHtml).not.toMatch(/<a[^>]*data-testid="nav-add-product"/);

    // Points tab uses storefront icon, never map pin.
    const storefrontMarkup = renderToStaticMarkup(createElement(KaidaIcon, { name: 'storefront' }));
    const priceListMarkup = renderToStaticMarkup(createElement(KaidaIcon, { name: 'price-list' }));
    const pinMarkup = renderToStaticMarkup(createElement(KaidaIcon, { name: 'pin' }));
    expect(ruHtml).toContain(storefrontMarkup);
    expect(ruHtml).toContain(priceListMarkup);
    expect(ruHtml).not.toContain(pinMarkup);
  });

  it('sets aria-current="page" accurately for every NavSection (showcase, prices, points, more)', async () => {
    const expectedHrefs: Record<NavSection, string> = {
      showcase: '/seller',
      prices: '/seller/price-list',
      points: '/seller/points',
      more: '/seller/more',
    };
    for (const [section, href] of Object.entries(expectedHrefs) as [NavSection, string][]) {
      const html = await renderWithLocale('ru', createElement(Nav, { active: section }));
      const activeLinks = [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>/g)];
      expect(activeLinks, `active=${section}`).toHaveLength(1);
      expect(activeLinks[0]![0], `active=${section}`).toContain(`href="${href}"`);
    }
  });

  it('renders unified stroke-2 arrow-left in Bar instead of legacy CSS mask i-left', async () => {
    const html = await renderWithLocale('ru', createElement(Bar, { title: 'Цены', onBack: () => undefined }));
    const arrowLeftSvg = renderToStaticMarkup(createElement(KaidaIcon, { name: 'arrow-left', size: 24 }));
    expect(html).toContain(arrowLeftSvg);
    expect(html).not.toContain('i-left');
  });
});

describe('W-NMI-NAV: SellerNavContext add-method routing & feature flag helpers', () => {
  it('builds safe creation URLs preserving origin back path and point context', () => {
    expect(buildSellerAddHref('manual', '/seller')).toBe('/seller?new=1');
    expect(buildSellerAddHref('batch', '/seller')).toBe('/seller/batch?back=%2Fseller');
    expect(buildSellerAddHref('text', '/seller')).toBe('/seller/text-input');
    expect(buildSellerAddHref('voice', '/seller')).toBe('/seller/voice-input');
    expect(buildSellerAddHref('photo', '/seller')).toBe('/seller/photo-input');

    expect(buildSellerAddHref('manual', '/seller/price-list')).toBe('/seller?new=1&back=%2Fseller%2Fprice-list');
    expect(buildSellerAddHref('batch', '/seller/points')).toBe('/seller/batch?back=%2Fseller%2Fpoints');
    expect(buildSellerAddHref('voice', '/seller/more')).toBe('/seller/voice-input?back=%2Fseller%2Fmore');

    const pointPath = '/seller/points/11111111-1111-4111-8111-111111111111/products?from=showcase';
    expect(buildSellerAddHref('manual', pointPath)).toBe(
      `/seller?new=1&at=11111111-1111-4111-8111-111111111111&back=${encodeURIComponent(pointPath)}`,
    );
    expect(buildSellerAddHref('photo', pointPath)).toBe(
      `/seller/photo-input?point=11111111-1111-4111-8111-111111111111&back=${encodeURIComponent(pointPath)}`,
    );

    // Open-redirect guard falls back safely to /seller.
    expect(buildSellerAddHref('manual', 'https://evil.example/phish')).toBe('/seller?new=1');
    expect(buildSellerAddHref('manual', '//evil.example/phish')).toBe('/seller?new=1');
  });

  it('computes creation methods from seller layout flags', () => {
    expect(sellerAddMethodsForFlags({ textInputEnabled: false, voiceInputEnabled: false, photoInputEnabled: false }))
      .toEqual(['manual', 'batch']);
    expect(sellerAddMethodsForFlags({ textInputEnabled: true, voiceInputEnabled: false, photoInputEnabled: false }))
      .toEqual(['manual', 'text']);
    expect(sellerAddMethodsForFlags({ textInputEnabled: true, voiceInputEnabled: true, photoInputEnabled: true }))
      .toEqual(['manual', 'text', 'voice', 'photo']);
  });
});

describe('W-NMI-NAV: Showcase CTA cleanup, PriceList nav guard & nested active states', () => {
  it('removes duplicate top CTA on filled showcase while keeping onboarding CTA, ActualityTask, quick price-list/pause, and storefront overview', () => {
    const src = readSource('src', 'app', 'seller', '_components', 'SellerShowcase.tsx');

    // Empty onboarding state keeps showcase-add-cta; filled showcase & loading/error do not duplicate it.
    expect(src).toContain('data-testid="showcase-add-cta"');
    expect(src).not.toContain('data-testid="showcase-price-list-cta"');
    expect(src).toContain('{onboardingCta}');
    expect(src).not.toContain('{cta}<SkeletonRows />');
    expect(src).toContain('aria-busy="true"><SkeletonRows /></main>');
    expect(src).toContain('<LoadError title={t(\'offers.loadError\')} onRetry={reload} /></main>');

    // Preserved core showcase features and semantic icon upgrades.
    expect(src).toContain('<ActualityTask');
    expect(src).toContain('<SellerIcon name="price-list" size={16} />{t(\'quickPrice.action\')}');
    expect(src).toContain('<SellerIcon name="pause" size={16} />{t(\'offerManage.disable\')}');
    expect(src).toContain('<SellerIcon name="storefront" size={18} />');
    expect(src).toContain('href="/seller/archive?from=showcase"');
    expect(src).toContain('className="photo-shortcut"');
  });

  it('wires SellerPriceList into 5-item Nav with dirty-navigation guard for both tab links and + Добавить', () => {
    const src = readSource('src', 'app', 'seller', '_components', 'SellerPriceList.tsx');
    expect(src).toContain('<Nav active="prices" />');
    expect(src).toContain('registerNavGuard');
    expect(src).toContain('requestAddProduct({ skipGuard: true })');
    expect(src).toContain("target?.kind === 'add'");
    expect(src).toContain("target?.kind === 'href'");
    expect(src).toContain('priceList.discardTitle');
  });

  it('sets nested active nav states on SellerArchive, SellerComplaints, SellerPointProducts, and PilotSellerInviteOnly', () => {
    const archive = readSource('src', 'app', 'seller', '_components', 'SellerArchive.tsx');
    expect(archive).toContain("const fromShowcase = params.get('from') === 'showcase';");
    expect(archive).toContain("const archiveNavActive = fromShowcase ? 'showcase' : 'more';");
    expect(archive).toContain('<Nav active={archiveNavActive} />');

    const complaints = readSource('src', 'app', 'seller', '_components', 'SellerComplaints.tsx');
    expect(complaints).toContain('<Nav active="more" />');
    expect(complaints).toContain("params.get('from') === 'more' ? '/seller/more' : '/seller'");

    const pilot = readSource('src', 'app', 'seller', '_components', 'PilotSellerInviteOnly.tsx');
    expect(pilot).toContain('activeTab: NavSection;');

    const navContext = readSource('src', 'app', 'seller', '_kaida', 'SellerNavContext.tsx');
    expect(navContext).toContain("method === 'price-list' ? 'price-list'");
  });
});

describe('W-NMI-NAV: Buyer 4-item navigation remains strictly 4 tabs without /for-you', () => {
  it('renders exactly 4 tabs in RU and KK and omits /for-you', async () => {
    const ruHtml = await renderWithLocale('ru', createElement(BuyerNav, { active: 'search' }));
    const kkHtml = await renderWithLocale('kk', createElement(BuyerNav, { active: 'more' }));

    const ruLabels = [...ruHtml.matchAll(/data-part="nav-label">([^<]+)</g)].map((m) => m[1]);
    expect(ruLabels).toEqual(['Поиск', 'Рядом', 'Сохранённое', 'Профиль']);

    const kkLabels = [...kkHtml.matchAll(/data-part="nav-label">([^<]+)</g)].map((m) => m[1]);
    expect(kkLabels).toEqual(['Іздеу', 'Маңайда', 'Таңдаулы', 'Профиль']);

    expect(ruHtml).not.toContain('/for-you');
    expect(kkHtml).not.toContain('/for-you');
    expect(ruHtml.match(/<a\b/g)).toHaveLength(4);
  });

  it('uses unified SearchIcon route in RouteButton instead of legacy mask', () => {
    const buyerUi = readSource('src', 'app', '(buyer)', '_ui', 'buyer-ui.tsx');
    expect(buyerUi).toContain('<SearchIcon name="route" size={16} />');
  });
});
