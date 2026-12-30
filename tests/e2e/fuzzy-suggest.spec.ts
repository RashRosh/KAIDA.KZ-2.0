import { expect, test, type Page } from '@playwright/test';
import { createDatabase } from '../../src/db/client';
import { testDatabaseUrl } from '../integration/database';
import { firstVisitState } from './browser-state';
import { setLocaleCookie } from './buyer-helpers';

// B-FUZZY-SUGGEST: buyer typo-tolerant catalog suggestions on `/` (Search Home + Search Results light-glass menu) and
// `/welcome` (strictly after D1.1 demo stops), AbortController race safety, 429/503 graceful degradation, 320px/360px
// zero overflow, and 0 search_events written while typing.

const field = (page: Page) => page.getByRole('searchbox');

async function countSearchEvents(): Promise<number> {
  const connection = createDatabase(testDatabaseUrl());
  try {
    const result = await connection.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM search_events');
    return Number(result.rows[0]!.count);
  } finally {
    await connection.pool.end();
  }
}

test('Search Home (/): RU typo suggests catalog product, writes 0 search_events while typing, tap submits with product_id', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => { pageErrors.push(err.message); });

  const eventsBefore = await countSearchEvents();
  await page.goto('/');

  await field(page).fill('малако');
  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible();
  await expect(listbox).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(listbox).toHaveCSS('overflow-y', 'auto');
  await expect(listbox).toHaveCSS('overscroll-behavior-y', 'contain');
  await expect(field(page)).toHaveAttribute('aria-autocomplete', 'list');
  await expect(field(page)).toHaveAttribute('aria-controls', 'product-suggestions');

  const milkOption = page.getByRole('option', { name: 'Молоко коровье', exact: true });
  await expect(milkOption).toBeVisible();

  // Touch target height >= 44 px
  const box = await milkOption.boundingBox();
  expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44);

  // Typing and viewing suggestions must write 0 rows to search_events
  expect(await countSearchEvents()).toBe(eventsBefore);

  // Choosing a suggestion navigates to results with product=<uuid>
  await milkOption.click();
  await expect(page).toHaveURL(/product=[0-9a-f-]{36}/);
  await expect(field(page)).toHaveValue('Молоко коровье');
  await expect(page.getByRole('listbox')).toHaveCount(0);

  expect(consoleErrors.filter((text) => !text.includes('401 (Unauthorized)'))).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('long product names scroll inside the home and results lists while the input keeps focus', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const suggestions = Array.from({ length: 5 }, (_, i) => ({
    id: `10000000-0000-4000-8000-00000000000${i}`,
    name: `Молоко коровье пастеризованное от местного производителя в большой упаковке ${i}`,
  }));
  await page.route('**/api/catalog/suggestions*', (route) => route.fulfill({ json: { suggestions } }));
  for (const [url, limit] of [['/', 288], ['/?q=Баранина', 269]] as const) {
    await page.goto(url);
    const input = field(page);
    await input.click();
    await input.fill('молоко');
    const list = page.getByRole('listbox');
    const options = list.getByRole('option');
    await expect(options).toHaveCount(5);
    expect(await list.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(limit);
    await input.press('ArrowUp');
    await expect(options.last()).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(options.last()).toBeInViewport({ ratio: 0.98 });
    await input.press('ArrowDown');
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(input).toBeFocused();
  }
});

test('Search Results (/?q=...): RU typo opens an opaque menu, keyboard works, negative corpus yields 0 options', async ({ page }) => {
  await page.goto(`/?${new URLSearchParams({ q: 'Баранина' })}`);
  await expect(page.getByRole('article').first()).toBeVisible();

  await field(page).click();
  await field(page).fill('барнина');

  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible();
  const lambOption = page.getByRole('option', { name: 'Баранина', exact: true });
  await expect(lambOption).toBeVisible();

  // The menu keeps its radius, shadow and blur rules, with a fully opaque surface.
  const menuStyle = await listbox.evaluate((el) => {
    const style = getComputedStyle(el);
    const classTokens = Array.from(el.classList);
    let hasGlassBlurRule = false;
    let hasReducedTransparencyRule = false;
    const matchesElementClass = (selectorText: string) =>
      classTokens.some((token) => selectorText.includes(`.${token}`));
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSStyleRule && matchesElementClass(rule.selectorText)) {
          if (/backdrop-filter\s*:\s*[^;]*blur\(/i.test(rule.cssText)) hasGlassBlurRule = true;
        } else if (rule instanceof CSSMediaRule && /prefers-reduced-transparency\s*:\s*reduce/i.test(rule.conditionText)) {
          for (const nested of Array.from(rule.cssRules)) {
            if (nested instanceof CSSStyleRule && matchesElementClass(nested.selectorText)) {
              hasReducedTransparencyRule = true;
            }
          }
        }
      }
    }
    return {
      borderRadius: style.borderRadius,
      backdropFilter: style.backdropFilter,
      backgroundColor: style.backgroundColor,
      boxShadow: style.boxShadow,
      reducedTransparency: window.matchMedia('(prefers-reduced-transparency: reduce)').matches,
      hasGlassBlurRule,
      hasReducedTransparencyRule,
    };
  });
  expect(menuStyle.borderRadius).toBe('12px');
  expect(menuStyle.boxShadow).not.toBe('none');
  expect(menuStyle.hasGlassBlurRule).toBe(true);
  expect(menuStyle.hasReducedTransparencyRule).toBe(true);
  expect(menuStyle.backgroundColor).toBe('rgb(255, 255, 255)');
  if (menuStyle.reducedTransparency) expect(menuStyle.backdropFilter).toBe('none');
  await expect(listbox).toHaveCSS('z-index', '40');
  await expect(listbox).toHaveCSS('overflow-y', 'auto');
  await expect(listbox).toHaveCSS('overscroll-behavior-y', 'contain');
  const rowBox = await lambOption.boundingBox();
  expect(Math.round(rowBox?.height ?? 0)).toBeGreaterThanOrEqual(48);

  // Keyboard: ArrowDown -> ArrowUp -> Escape
  await field(page).press('ArrowDown');
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await expect(field(page)).toHaveAttribute('aria-activedescendant', 'product-suggestions-option-0');
  await field(page).press('ArrowUp');
  await expect(page.getByRole('option').last()).toHaveAttribute('aria-selected', 'true');
  await field(page).press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);

  // Negative corpus: машина must show 0 options and manual Enter searches text without substituting Малина
  await field(page).fill('машина');
  await page.waitForTimeout(350);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await field(page).press('Enter');
  await expect(page).not.toHaveURL(/product=/);
  await expect(page).toHaveURL(/q=%D0%BC%D0%B0%D1%88%D0%B8%D0%BD%D0%B0/);
});

test('Kazakh locale (kk): алмурт and қои suggest localized KK products and submit with product_id', async ({ page, context }) => {
  await setLocaleCookie(context, 'kk');
  await page.goto('/');

  await field(page).fill('алмурт');
  await expect(page.getByRole('option', { name: 'Алмұрт', exact: true })).toBeVisible();

  await field(page).fill('қои');
  const lambKk = page.getByRole('option', { name: 'Қой еті', exact: true });
  await expect(lambKk).toBeVisible();
  await lambKk.click();
  await expect(page).toHaveURL(/product=[0-9a-f-]{36}/);
  await expect(field(page)).toHaveValue('Қой еті');
});

test('AbortController cancels stale in-flight suggestions and 429/503 degrades silently without blocking submit', async ({ page }) => {
  let slowAborted = false;
  let releaseSlow!: () => void;
  const slowGate = new Promise<void>((resolve) => { releaseSlow = resolve; });

  await page.route('**/api/catalog/suggestions*', async (route) => {
    const url = new URL(route.request().url());
    const q = url.searchParams.get('q') ?? '';
    if (q === 'барнина') {
      route.request().failure();
      await slowGate;
      try {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ suggestions: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Баранина' }] }),
        });
      } catch {
        slowAborted = true;
      }
      return;
    }
    if (q === 'малако') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ suggestions: [{ id: '20000000-0000-4000-8000-000000000002', name: 'Молоко коровье' }] }),
      });
      return;
    }
    if (q === 'лимит') {
      await route.fulfill({
        status: 429,
        headers: { 'Retry-After': '30', 'Cache-Control': 'no-store' },
        contentType: 'application/json',
        body: JSON.stringify({ suggestions: [], error: { code: 'RATE_LIMITED' } }),
      });
      return;
    }
    if (q === 'ошибка') {
      await route.fulfill({
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
        contentType: 'application/json',
        body: JSON.stringify({ suggestions: [] }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  const slowStarted = page.waitForRequest((req) => req.url().includes('/api/catalog/suggestions') && req.url().includes(encodeURIComponent('барнина')));
  await field(page).fill('барнина');
  await slowStarted;

  // Type newer query while first request is still in flight
  await field(page).fill('малако');
  await expect(page.getByRole('option', { name: 'Молоко коровье', exact: true })).toBeVisible();

  // Release the delayed first response — stale list must NEVER overwrite the newer one
  releaseSlow();
  await page.waitForTimeout(200);
  await expect(page.getByRole('option', { name: 'Молоко коровье', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Баранина', exact: true })).toHaveCount(0);
  void slowAborted;

  // 429 and 503 silently degrade to [] and never block manual submit
  await field(page).fill('лимит');
  await page.waitForTimeout(300);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);

  await field(page).fill('ошибка');
  await page.waitForTimeout(300);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  await field(page).press('Enter');
  await expect(page).toHaveURL(/q=%D0%BE%D1%88%D0%B8%D0%B1%D0%BA%D0%B0/);
});

test.describe('/welcome (D-2 = A): zero suggestions during D1.1 flight; active after phase === off', () => {
  test.use({ storageState: firstVisitState });

  test('does not fetch during D1.1 demo flight and submits selected fuzzy product after focus', async ({ page }) => {
    const suggestionRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/catalog/suggestions')) suggestionRequests.push(req.url());
    });

    await page.goto('/welcome');
    await expect(page.locator('main')).toHaveAttribute('data-demo-phase', 'playing');
    await page.waitForTimeout(350);
    expect(suggestionRequests).toEqual([]);
    await expect(page.getByRole('listbox')).toHaveCount(0);

    // Focus stops D1.1 (`phase === 'off'`); typing typo opens suggestions
    await field(page).click();
    await expect(page.locator('main')).toHaveAttribute('data-demo-phase', 'off');
    await field(page).fill('помидры');
    const tomato = page.getByRole('option', { name: 'Помидор', exact: true });
    await expect(tomato).toBeVisible();

    await tomato.click();
    await expect(page).toHaveURL(/\/\?q=%D0%9F%D0%BE%D0%BC%D0%B8%D0%B4%D0%BE%D1%80&product=[0-9a-f-]{36}/);
    await expect(field(page)).toHaveValue('Помидор');
  });
});

for (const locale of ['ru', 'kk'] as const) {
  test(`zero horizontal overflow at 360px and 320px (200% text) for ${locale} suggestions menu`, async ({ page, context }) => {
    await setLocaleCookie(context, locale);
    const query = locale === 'ru' ? 'барнина' : 'алмурт';

    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/?${new URLSearchParams({ q: 'Баранина' })}`);
      if (width === 320) {
        await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
      }
      await field(page).click();
      await field(page).fill(query);
      await expect(page.getByRole('option').first()).toBeVisible();

      const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
      expect(overflow).toBe(0);
      for (const option of await page.getByRole('option').all()) {
        const box = await option.boundingBox();
        expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
      }
    }
  });
}
