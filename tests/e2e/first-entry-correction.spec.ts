import { expect, test } from '@playwright/test';
import { firstVisitState, returningVisitorState } from './browser-state';

// Direct Search Home (ASTAP rebrand): `/` always opens Search Home directly for both first-time
// and returning visitors, with zero welcome animation; `/welcome` redirects cleanly to `/`.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'The current delivery gate is mobile + Russian.');
});

test.use({ storageState: firstVisitState });

test('the first generic / renders Search Home immediately without redirecting to /welcome', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('img', { name: 'ASTAP' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
  await expect(page.getByRole('searchbox', { name: 'Какой товар ищете?' })).toBeVisible();
  await expect(page.locator('.fe-live')).toHaveCount(0);
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);
  await expect(page.getByText('Выберите язык')).toHaveCount(0);
});

test('returning visitors and «Поиск» navigation open Search Home directly', async ({ browser }) => {
  const context = await browser.newContext({ storageState: returningVisitorState });
  const page = await context.newPage();

  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
  await expect(page.getByRole('searchbox', { name: 'Какой товар ищете?' })).toBeVisible();

  await page.getByRole('navigation').getByRole('link', { name: 'Профиль', exact: true }).click();
  await expect(page).toHaveURL(/\/more$/);
  await page.getByRole('navigation').getByRole('link', { name: 'Поиск', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('searchbox', { name: 'Какой товар ищете?' })).toBeVisible();

  await context.close();
});

test('/welcome redirects directly to / without redirect loop or welcome animation', async ({ browser }) => {
  const context = await browser.newContext({ storageState: returningVisitorState });
  const page = await context.newPage();
  await page.goto('/welcome');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
  await expect(page.locator('.fe-live')).toHaveCount(0);
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);
  await context.close();
});

test('deep links with ?q= open results directly and empty submit stays on /', async ({ page }) => {
  await page.goto('/?q=%D0%B1%D0%B0%D1%80%D0%B0%D0%BD%D0%B8%D0%BD%D0%B0');
  await expect(page).toHaveURL(/\/\?q=/);
  await expect(page.getByRole('article').first()).toBeVisible();

  await page.evaluate(() => window.sessionStorage.clear());
  await page.goto('/');
  const field = page.getByRole('searchbox', { name: 'Какой товар ищете?' });
  await field.fill('  ');
  await field.press('Enter');
  await expect(page.locator('#search-validation')).toContainText('Введите название товара');
  await expect(page).toHaveURL(/\/$/);
});
