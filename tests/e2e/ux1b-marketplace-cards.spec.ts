import { expect, test, type Page } from '@playwright/test';

// D2 B03 revises the old visual target: photo/fallback, name, price, point, address+Seller, heart, contacts and route.
// Hours/comment/interest remain on Offer. The whole card opens the Offer; actions stay separate and focusable.

async function searchLamb(page: Page) {
  await page.goto('/');
  await page.getByLabel('Какой товар ищете?').fill('баранина');
  await page.getByLabel('Какой товар ищете?').press('Enter');
  await expect(page.getByRole('list', { name: 'Предложения', exact: true })).toBeVisible();
  return page.getByRole('list', { name: 'Предложения', exact: true });
}

test('real Search results use the B03 card without invented media', async ({ page }) => {
  const list = await searchLamb(page);
  const card = list.getByRole('article').filter({ hasText: 'Тестовая мясная точка' });

  await expect(card.getByRole('heading', { name: 'Баранина', exact: true })).toBeVisible();
  await expect(card).toContainText(/4\s200\s₸\s*\/\s*кг/);
  await expect(card.getByText('Тестовая мясная точка', { exact: true })).toBeVisible();
  await expect(card.getByTestId('card-place')).toContainText('Алматы, Зелёный базар, тестовый павильон 12');
  await expect(card.getByTestId('card-availability')).toBeVisible();
  await expect(card.getByTestId('card-menu-trigger')).toBeVisible();
  // Marketplace UI v5: Route & contacts live on Offer Detail, not in the card footer.
  await expect(card.getByRole('link', { name: 'Маршрут до Тестовая мясная точка', exact: true })).toHaveCount(0);
  // The seed has no photo: the neutral fallback, never an invented picture.
  await expect(card.locator('.i-logo')).toBeVisible();
  await expect(card.locator('video')).toHaveCount(0);
  await expect(card.locator('img')).toHaveCount(0);

  await expect(card.getByTestId('card-place')).toContainText('Асыл Ет, тестовый продавец');
  await expect(card.getByText('Свежий привоз.', { exact: true })).toHaveCount(0);
  await expect(card.getByRole('button', { name: /сохран/i })).toHaveCount(1);
  await expect(card.getByTestId('opening-hours')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the whole card opens the offer page while card actions and Offer detail route/contacts stay separate focusable actions', async ({ page }) => {
  const list = await searchLamb(page);
  const card = list.getByRole('article').filter({ hasText: 'Тестовая мясная точка' });
  const title = card.getByRole('link', { name: 'Баранина', exact: true });
  const menuTrigger = card.getByTestId('card-menu-trigger');

  // Keyboard: the card link, then its own action button, each a separate stop with zero nested interactive elements.
  await title.focus();
  await expect(title).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menuTrigger).toBeFocused();
  await expect(card.locator('a a, a button, button a')).toHaveCount(0);

  // A tap anywhere on the card body (here: on the photo area) opens the offer page with separate focusable Call and Route links.
  await card.click({ position: { x: 24, y: 24 } });
  await expect(page).toHaveURL(/\/offers\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { name: 'Баранина', level: 2 })).toBeVisible();
  const call = page.getByRole('link', { name: 'Позвонить продавцу', exact: true });
  const route = page.getByRole('link', { name: 'Маршрут до Тестовая мясная точка', exact: true });
  await expect(call).toBeVisible();
  await expect(route).toBeVisible();
  await call.focus();
  await expect(call).toBeFocused();
  await route.focus();
  await expect(route).toBeFocused();
});
