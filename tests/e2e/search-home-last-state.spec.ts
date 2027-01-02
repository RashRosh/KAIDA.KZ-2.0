import { expect, test, type Page } from '@playwright/test';
import { firstVisitState } from './browser-state';

// Stage 6C (docs/slices/search-home-last-state): the Search Home (field + ≤5 chips, no feed), the layout after a search and
// the last Search of the tab reopened by «Поиск» with fresh results. Mobile + Russian is the current gate
// (PROJECT_RULES.md §18.5); specs start as a returning visitor (language chosen, First Entry already shown).
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'The current delivery gate is mobile + Russian.');
});

const STORAGE_KEY = 'kaida:last-search';
const field = (page: Page) => page.getByRole('searchbox', { name: 'Какой товар ищете?' });
const chips = (page: Page) => page.getByRole('group', { name: 'Примеры поиска' }).getByRole('button');
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true });
const storedState = (page: Page) => page.evaluate((key) => window.sessionStorage.getItem(key), STORAGE_KEY);

async function mockGeolocation(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__geoCalls', { value: 0, writable: true, configurable: true });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition(success: PositionCallback) {
          (window as unknown as { __geoCalls: number }).__geoCalls += 1;
          success({
            coords: { latitude: 43.238949, longitude: 76.889709, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null, toJSON: () => ({}) },
            timestamp: Date.now(),
            toJSON: () => ({}),
          } as GeolocationPosition);
        },
      },
    });
  });
}
const geoCalls = (page: Page) => page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls);

async function pinSeedExamples(page: Page) {
  await page.route('**/api/search/examples*', (route) => route.fulfill({
    json: {
      examples: [
        { productId: '10000000-0000-4000-8000-000000000001', label: 'Баранина', query: 'Баранина', nameLocale: 'ru' },
        { productId: '10000000-0000-4000-8000-000000000002', label: 'Говядина', query: 'Говядина', nameLocale: 'ru' },
      ],
    },
  }));
}

async function ensureTwoSearchOffers(page: Page, dupId: string) {
  await page.route((url) => url.pathname === '/api/search', async (route) => {
    try {
      const response = await route.fetch();
      const data = await response.json();
      if (Array.isArray(data.offers) && data.offers.length === 1) {
        data.offers = [data.offers[0], { ...data.offers[0], id: dupId }];
      }
      await route.fulfill({ response, json: data });
    } catch {
      // Ignore aborted/disposed fetch during navigation or page teardown.
    }
  });
}

test('the Search Home shows the B02 title, the field at the top and at most five live chips, with no feed and no request', async ({ page }) => {
  let searchRequests = 0;
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/search') searchRequests += 1; });
  await page.goto('/');
  await expect(field(page)).toBeVisible();
  await expect(chips(page).first()).toBeVisible();
  const chipCount = await chips(page).count();
  expect(chipCount).toBeGreaterThanOrEqual(2);
  expect(chipCount).toBeLessThanOrEqual(5);
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByText(/^Порядок:/)).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
  await expect(page.getByText('Пример · так выглядит результат')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Порядок результатов: / })).toHaveCount(0);
  // D6: the field sits under the B02 title near the top, not centred (search-home-last-state §3.1 revised).
  const box = await field(page).boundingBox();
  expect(box?.y ?? 999).toBeLessThan(250);
  expect(searchRequests).toBe(0);
  expect(await storedState(page)).toBeNull();
});

test('a Home chip starts Search; B03 results and empty state omit the chips', async ({ page }) => {
  await pinSeedExamples(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Баранина', exact: true }).click();
  await expect(page.getByRole('article').first()).toBeVisible();
  const box = await field(page).boundingBox();
  expect(box?.y ?? 999).toBeLessThan(120);
  await expect(chips(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Порядок результатов: |Узнать расстояние$)/ })).toBeVisible();

  // The empty state keeps the editable query, without a second query row.
  await field(page).fill('несуществующийтовар');
  await field(page).press('Enter');
  await expect(page.getByText('Не нашли такой товар')).toBeVisible();
  await expect(chips(page)).toHaveCount(0);
});

test('an empty query creates no Search state and the Home layout stays', async ({ page }) => {
  await page.goto('/');
  await field(page).fill('   ');
  await field(page).press('Enter');
  await expect(page.locator('#search-validation')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  expect((await field(page).boundingBox())?.y ?? 999).toBeLessThan(250);
  expect(await storedState(page)).toBeNull();
});

test('«Поиск» reopens the last search with fresh results after Рядом, Ещё and an Offer page', async ({ page }) => {
  await pinSeedExamples(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Баранина', exact: true }).click();
  await expect(page.getByRole('article').first()).toBeVisible();

  for (const other of ['Рядом', 'Профиль']) {
    await nav(page, other).click();
    await expect(page).not.toHaveURL(/\/\?q=/);
    await expect(nav(page, 'Поиск')).toHaveAttribute('href', /\/\?q=/);
    const request = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/search' && r.url().includes('q='));
    await nav(page, 'Поиск').click();
    await request;
    await expect(page).toHaveURL(/\/\?q=/);
    await expect(field(page)).toHaveValue('Баранина');
    await expect(page.getByRole('article').first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0);
  }

  // From an Offer page: D3 (B08) has no bottom navigation there, the way back is the arrow in its top bar.
  await page.getByRole('article').first().getByRole('link').first().click();
  await expect(page).toHaveURL(/\/offers\//);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  const again = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/search');
  await page.getByRole('link', { name: 'Назад' }).click();
  await again;
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(field(page)).toHaveValue('Баранина');
});

test('the tab state holds only the query and the preferences — no results, no coordinates, no other storage', async ({ page, context }) => {
  await pinSeedExamples(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Баранина', exact: true }).click();
  await expect(page.getByRole('article').first()).toBeVisible();
  const raw = await storedState(page);
  expect(JSON.parse(raw ?? 'null')).toMatchObject({ query: 'Баранина', sort: 'relevance' });
  for (const forbidden of ['offers', 'latitude', 'longitude', 'price', 'radius']) expect(raw).not.toContain(forbidden);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY)).toBeNull();
  expect((await context.cookies()).some((cookie) => cookie.name === STORAGE_KEY || cookie.value.includes('Баранина'))).toBe(false);
  expect(new URL(page.url()).searchParams.get('q')).toBe('Баранина');
});

test('a restored distance sort falls back to the default relevance without coordinates and without asking for geolocation', async ({ page }) => {
  await mockGeolocation(page);
  await pinSeedExamples(page);
  // Ensure >=2 offers so the sort dropdown renders (UI-28-01 hides sort when result count == 1).
  await ensureTwoSearchOffers(page, '40000000-0000-4000-8000-000000000999');
  await page.goto('/');
  await page.getByRole('button', { name: 'Баранина', exact: true }).click();
  await expect(page.getByRole('article').first()).toBeVisible();
  await page.getByRole('button', { name: /^Порядок результатов: / }).click();
  await page.getByRole('group', { name: 'Порядок результатов' }).getByRole('button', { name: /Сначала ближе/ }).click();
  await expect(page.getByRole('button', { name: /^Порядок результатов: / })).toHaveAttribute('aria-label', 'Порядок результатов: Сначала ближе');
  expect(await geoCalls(page)).toBe(1);
  expect(JSON.parse((await storedState(page)) ?? 'null')).toMatchObject({ sort: 'distance', direction: 'asc' });

  await nav(page, 'Профиль').click();
  await expect(page).toHaveURL(/\/more$/);
  await expect(nav(page, 'Поиск')).toHaveAttribute('href', /\/\?q=/);
  const restored = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/search' && r.url().includes('q='));
  await nav(page, 'Поиск').click();
  await restored;
  await expect(page).toHaveURL(/\/\?q=/);
  await expect(page.getByRole('article').first()).toBeVisible();
  // The tab state and the screen agree on the normalized values; no prompt was triggered.
  await expect.poll(async () => JSON.parse((await storedState(page)) ?? 'null')).toMatchObject({ query: 'Баранина', sort: 'relevance' });
  await page.getByRole('button', { name: /^Порядок результатов: / }).click();
  await expect(page.getByRole('group', { name: 'Порядок результатов' }).getByRole('button', { name: 'По совпадению', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // Returning did not ask again: the counter is still the one explicit request made before leaving.
  expect(await geoCalls(page)).toBe(1);

  // A later explicit choice of «Сначала ближе» is a geolocation intent again (the list is still open from the check above).
  await page.getByRole('group', { name: 'Порядок результатов' }).getByRole('button', { name: /Сначала ближе/ }).click();
  await expect.poll(() => geoCalls(page)).toBe(2);
});

test('a price sort and its direction are restored; a Stage 5 state degrades to the default relevance without a radius', async ({ page }) => {
  await ensureTwoSearchOffers(page, '40000000-0000-4000-8000-000000000998');
  await page.addInitScript((key) => {
    if (!window.sessionStorage.getItem(key)) {
      window.sessionStorage.setItem(key, JSON.stringify({ v: 2, query: 'Баранина', sort: 'price', direction: 'desc' }));
    }
  }, STORAGE_KEY);
  await page.goto('/');
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Порядок результатов: / })).toHaveAttribute('aria-label', 'Порядок результатов: Сначала дороже');

  // The Stage 5 / 6C value (query + sort + radius) keeps the query, drops the radius and falls back without coordinates.
  const legacy = await page.context().newPage();
  await legacy.addInitScript((key) => {
    window.sessionStorage.setItem(key, JSON.stringify({ v: 1, query: 'Баранина', sort: 'distance', radiusMeters: 3000 }));
  }, STORAGE_KEY);
  await legacy.goto('/');
  await expect(legacy.getByRole('article').first()).toBeVisible();
  await expect(legacy.getByRole('searchbox', { name: 'Какой товар ищете?' })).toHaveValue('Баранина');
  await expect.poll(async () => JSON.parse((await storedState(legacy)) ?? 'null')).toEqual({ v: 2, query: 'Баранина', sort: 'relevance' });
  await legacy.close();
});

test('a plain / with a last search reopens it; another tab and damaged storage give the Home', async ({ page, context }) => {
  await pinSeedExamples(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Баранина', exact: true }).click();
  await expect(page.getByRole('article').first()).toBeVisible();

  const request = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/search');
  await page.goto('/');
  await request;
  await expect(page.getByRole('article').first()).toBeVisible();

  // A new tab has its own session state.
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('searchbox', { name: 'Какой товар ищете?' })).toBeVisible();
  await expect(other.getByRole('article')).toHaveCount(0);
  await expect(other.getByRole('group', { name: 'Примеры поиска' }).getByRole('button').first()).toBeVisible();
  await other.close();

  // Damaged storage is ignored without an error.
  const damaged = await context.newPage();
  await damaged.addInitScript((key) => window.sessionStorage.setItem(key, '{bad'), STORAGE_KEY);
  await damaged.goto('/');
  await expect(damaged.getByRole('searchbox', { name: 'Какой товар ищете?' })).toBeVisible();
  await expect(damaged.getByRole('article')).toHaveCount(0);
  await damaged.close();
});

test('a deep link searches, updates the last search and Back from an Offer returns to the same results', async ({ page }) => {
  await page.goto('/?q=%D0%B1%D0%B0%D1%80%D0%B0%D0%BD%D0%B8%D0%BD%D0%B0');
  await expect(page.getByRole('article').first()).toBeVisible();
  expect(JSON.parse((await storedState(page)) ?? 'null').query).toBe('баранина');
  await page.getByRole('article').first().getByRole('link').first().click();
  await expect(page).toHaveURL(/\/offers\//);
  await page.goBack();
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(field(page)).toHaveValue('баранина');
});

test.describe('a first visit through a deep link (no intro marker)', () => {
  test.use({ storageState: firstVisitState });

  test('«Поиск» reopens the last search and never First Entry; the generic / still follows 6B', async ({ page }) => {
    await page.goto('/?q=%D0%B1%D0%B0%D1%80%D0%B0%D0%BD%D0%B8%D0%BD%D0%B0');
    await expect(page.getByRole('article').first()).toBeVisible();
    await nav(page, 'Рядом').click();
    await expect(page).toHaveURL(/\/nearby$/);
    await nav(page, 'Поиск').click();
    await expect(page).toHaveURL(/\/\?q=/);
    await expect(page.getByRole('article').first()).toBeVisible();
    await expect(page).not.toHaveURL(/\/welcome/);

    // Same-tab / reopens the last search in this tab and never redirects to /welcome.
    await page.goto('/');
    await expect(page).toHaveURL(/\/\?q=/);
    await expect(page.getByRole('article').first()).toBeVisible();
    await expect(page).not.toHaveURL(/\/welcome/);

    // A fresh tab with empty sessionStorage opening / lands directly on Search Home (never /welcome).
    const fresh = await page.context().newPage();
    try {
      await fresh.goto('/');
      await expect(fresh).toHaveURL(/\/$/);
      await expect(fresh.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
      await expect(fresh).not.toHaveURL(/\/welcome/);
    } finally {
      await fresh.close();
    }
  });
});
