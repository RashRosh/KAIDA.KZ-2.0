import { expect, test, type Page } from '@playwright/test';

// buyer-nav-unify (docs/slices/buyer-nav-unify): one four-item bottom navigation of the new design on every buyer
// screen — migrated (Search, Nearby, Saved) and not yet migrated («Ещё», sign-in, First Entry) alike. «Ещё» no longer
// repeats «Сохранённое» as a list row. 360 px and 320 px + 200% screenshots (2x) for the PO's acceptance.

const NAV_NAME = 'Основная навигация';
const ITEMS = ['Поиск', 'Рядом', 'Сохранённое', 'Профиль'];
const SCREENS = [
  { path: '/', active: 'Поиск' },
  { path: '/nearby', active: 'Рядом' },
  { path: '/favourites', active: 'Сохранённое' },
  { path: '/more', active: 'Профиль' },
  { path: '/login', active: 'Профиль' },
  { path: '/welcome', active: 'Поиск' },
] as const;

type NavLook = { height: number; background: string; borderTop: string; columns: number; pills: number; activePill: string; activeColor: string; idleColor: string };

async function navLook(page: Page): Promise<NavLook> {
  const nav = page.getByRole('navigation', { name: NAV_NAME });
  return nav.evaluate((element) => {
    const style = getComputedStyle(element);
    const links = [...element.querySelectorAll('a')];
    const active = links.find((link) => link.getAttribute('aria-current') === 'page')!;
    const idle = links.find((link) => link !== active)!;
    return {
      height: Math.round(element.getBoundingClientRect().height),
      background: style.backgroundColor,
      borderTop: `${style.borderTopWidth} ${style.borderTopColor}`,
      columns: style.gridTemplateColumns.split(' ').length,
      pills: element.querySelectorAll('[data-part="nav-pill"] svg').length,
      activePill: getComputedStyle(active.querySelector('[data-part="nav-pill"]')!).backgroundColor,
      activeColor: getComputedStyle(active).color,
      idleColor: getComputedStyle(idle).color,
    };
  });
}

async function capture(page: Page, info: { outputPath: (name: string) => string }, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
}

async function labelsFit(page: Page) {
  const clipped = await page.getByRole('navigation', { name: NAV_NAME }).evaluate((element) =>
    [...element.querySelectorAll('a')].filter((link) => link.scrollWidth > link.clientWidth + 1).map((link) => link.textContent));
  expect(clipped).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Buyer navigation acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 760 });
});

test('every buyer screen shows the same four-item navigation with one active section', async ({ page }) => {
  let reference: NavLook | null = null;
  for (const { path, active } of SCREENS) {
    await page.goto(path);
    const nav = page.getByRole('navigation', { name: NAV_NAME });
    await expect(nav.getByRole('link')).toHaveText(ITEMS);
    await expect(nav.getByRole('link', { name: active, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    const look = await navLook(page);
    expect(look.columns, path).toBe(4);
    expect(look.pills, path).toBe(4);
    if (!reference) reference = look;
    else expect(look, `${path} looks like /`).toEqual(reference);
    await labelsFit(page);
  }
});

test('«Сохранённое» is a navigation tab, not a row of «Ещё»', async ({ page }) => {
  await page.goto('/more');
  await expect(page.getByRole('link', { name: 'Сохранённое', exact: true })).toHaveCount(1);
  await expect(page.getByRole('main').getByRole('link', { name: 'Сохранённое' })).toHaveCount(0);
  // The rest of «Ещё» stays: sign-in, language, the seller entry.
  await expect(page.getByRole('button', { name: /^Войти/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Язык' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^(Продавцам|Моя витрина)$/ })).toBeVisible();

  await page.getByRole('navigation', { name: NAV_NAME }).getByRole('link', { name: 'Сохранённое', exact: true }).click();
  await expect(page).toHaveURL(/\/favourites$/);
  await expect(page.getByRole('navigation', { name: NAV_NAME }).getByRole('link', { name: 'Сохранённое', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('acceptance screenshots: 360 px and 320 px + 200% text', async ({ page }, info) => {
  for (const { path } of SCREENS) {
    const name = path === '/' ? 'search' : path.slice(1);
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto(path);
    await expect(page.getByRole('navigation', { name: NAV_NAME })).toBeVisible();
    await capture(page, info, `${name}-360`);
  }
  for (const path of ['/more', '/favourites']) {
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto(path);
    await page.addStyleTag({ content: 'html{font-size:32px!important}' });
    await labelsFit(page);
    await capture(page, info, `${path.slice(1)}-320-200pct`);
  }
});
