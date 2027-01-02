import { expect, test } from '@playwright/test';

type Page = import('@playwright/test').Page;

// buyer-screens-mockup (revises UX1A / UX1A1): the site header and its menu leave buyer routes; every buyer screen is
// the phone column of the accepted mockup with the bottom navigation «Поиск / Рядом / Сохранённое / Ещё».
// buyer-nav-unify (PO 2026-12-09): the four-item navigation is the same on every buyer screen.

const NAV_NAME = 'Основная навигация';

async function expectBuyerShell(page: Page, navItems: string[] = ['Поиск', 'Рядом', 'Сохранённое', 'Профиль'], columnMax = 480) {
  const nav = page.getByRole('navigation', { name: NAV_NAME });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('link')).toHaveText(navItems);
  await expect(page.getByRole('banner').filter({ has: page.getByRole('link', { name: 'ASTAP, главная' }) })).toHaveCount(0);
  await expect(page.getByRole('search', { name: 'Поиск из шапки' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Открыть меню', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // On mobile (<1024px): centered phone column at most columnMax with bottom navigation.
  // On desktop (>=1024px, D-Desk-1): full-bleed top bar shell with bounded, centered main content and zero horizontal overflow.
  const ph = page.locator('.kaida-app > .ph');
  await expect(ph).toBeVisible();
  const column = await ph.boundingBox();
  const viewport = page.viewportSize()!;
  expect(column).not.toBeNull();
  const navBox = (await nav.boundingBox())!;
  if (viewport.width >= 1024) {
    const clientWidth = await page.evaluate(() => document.body.clientWidth);
    expect(column!.width).toBeGreaterThanOrEqual(Math.min(clientWidth, 1600) - 1);
    const sidebar = await page.locator('[data-part="buyer-topbar"]').boundingBox();
    expect(sidebar).not.toBeNull();
    expect(sidebar!.y).toBeLessThanOrEqual(1);
    expect(sidebar!.width).toBeGreaterThanOrEqual(200);
    expect(sidebar!.width).toBeLessThanOrEqual(240);
    expect(navBox.x).toBeGreaterThanOrEqual(sidebar!.x - 1);
    expect(navBox.x + navBox.width).toBeLessThanOrEqual(sidebar!.x + sidebar!.width + 1);
    const main = await page.locator('.kaida-app > .ph > main').boundingBox();
    expect(main).not.toBeNull();
    expect(main!.x).toBeGreaterThanOrEqual(sidebar!.x + sidebar!.width - 1);
    expect(main!.width).toBeLessThanOrEqual(columnMax);
  } else {
    expect(column!.width).toBeLessThanOrEqual(columnMax);
    expect(Math.abs(column!.x + column!.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(navBox.y + navBox.height - viewport.height)).toBeLessThanOrEqual(1);
  }
}

test('buyer routes share the mockup phone column and bottom navigation without horizontal overflow', async ({ page }) => {
  const viewport = page.viewportSize()!;
  const isDesktop = viewport.width >= 1024;
  for (const path of ['/', '/nearby', '/more', '/login']) {
    await page.goto(path);
    const maxCol = isDesktop
      ? (path === '/nearby' ? 1360 : 960)
      : (path === '/' || path === '/nearby' ? 720 : undefined);
    await expectBuyerShell(page, undefined, maxCol);
    if (path === '/login') await expect(page.getByRole('dialog', { name: 'Вход в ASTAP' })).toBeVisible();
  }

  await page.goto('/');
  // The mockup's fonts and field shape, not the Pass 3 tokens.
  expect(await page.locator('.kaida').first().evaluate((element) => getComputedStyle(element).fontFamily)).toContain('Roboto');
  await expect(page.getByLabel('Какой товар ищете?')).toBeVisible();
});

test('active navigation state follows the current buyer section', async ({ page }) => {
  for (const [path, activeLabel] of [
    ['/', 'Поиск'],
    ['/nearby', 'Рядом'],
    ['/more', 'Профиль'],
  ] as const) {
    await page.goto(path);
    const nav = page.getByRole('navigation', { name: NAV_NAME });
    await expect(nav.getByRole('link', { name: activeLabel, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  }

  await page.getByRole('navigation', { name: NAV_NAME }).getByRole('link', { name: 'Поиск', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel('Какой товар ищете?')).toBeVisible();
});

// The seller area is the accepted seller mockup (PROJECT_RULES §18.1): its own header and bottom navigation, no site shell.
test('seller area uses the seller app shell without horizontal overflow', async ({ page }) => {
  await page.goto('/seller');
  await expect(page.getByRole('heading', { name: 'Моя витрина', level: 1 })).toBeVisible();
  await expect(page.getByRole('search', { name: 'Поиск из шапки' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Войти' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('anonymous seller entry opens auth over the current page', async ({ page }) => {
  await page.goto('/more');
  await page.getByRole('link', { name: 'Продавцам', exact: true }).click();
  await expect(page).toHaveURL('/more');
  await expect(page.getByRole('dialog', { name: 'Вход в ASTAP' })).toBeVisible();
});
