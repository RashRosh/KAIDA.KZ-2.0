import { expect, test, type Page } from '@playwright/test';

const id = (n: number) => `f1600000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const point1 = {
  id: id(101),
  name: 'Павильон 12 · Зелёный базар',
  addressText: 'ул. Жибек Жолы, 53',
  type: 'market' as const,
  geo: { latitude: 43.2641, longitude: 76.9532 },
};

const existingOffer = {
  id: id(201),
  cardId: id(301),
  status: 'active' as const,
  product: { id: id(401), name: 'Яблоки Апорт' },
  location: point1,
  price: { amount: '1200', currency: 'KZT' as const, unit: 'кг', unitChoice: { code: 'kg' as const } },
  sellerComment: 'Свежие',
  lastConfirmedAt: '2026-12-20T08:00:00.000Z',
  buyerVisible: true,
};

async function mockSellerBatch(page: Page) {
  const requests: { url: string; body: unknown }[] = [];

  await page.route('**/api/auth/me*', (route) =>
    route.fulfill({ json: { authenticated: true, user: { id: id(900), phone: '+77011112233', role: 'seller' } } }),
  );
  await page.route('**/api/seller/me*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point1] } } }),
  );
  await page.route('**/api/seller/offers*', (route) =>
    route.fulfill({ json: { offers: [existingOffer] } }),
  );
  await page.route('**/api/catalog/suggestions*', (route) =>
    route.fulfill({
      json: {
        suggestions: [
          { id: id(501), name: 'Баранина' },
          { id: id(502), name: 'Баранина мякоть' },
        ],
      },
    }),
  );
  await page.route('**/api/seller/change-sets', async (route) => {
    const body = route.request().postDataJSON();
    requests.push({ url: '/api/seller/change-sets', body });
    await route.fulfill({
      status: 201,
      json: { changeSet: { id: id(801) } },
    });
  });
  await page.route('**/api/seller/change-sets/batch', async (route) => {
    const body = route.request().postDataJSON();
    requests.push({ url: '/api/seller/change-sets/batch', body });
    await route.fulfill({
      status: 404,
      json: {
        error: {
          code: 'PRODUCT_NOT_FOUND',
          message: 'Такого товара пока нет в каталоге.',
          itemIndex: 1,
        },
      },
    });
  });

  return requests;
}

test('K-16: plain seller batch UX supports catalog autocomplete, 1-row single submit, per-row validation & server errors, and responsive layout', async ({ page }) => {
  const requests = await mockSellerBatch(page);

  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/seller/batch');

  // Plain seller copy (no technical jargon; add mode opens directly on rows with shared point).
  await expect(page.getByRole('heading', { name: 'Добавить списком', exact: true })).toBeVisible();
  await expect(page.getByTestId('batch-shared-point')).toContainText(point1.name);
  await expect(page.getByText('Изменить несколько товаров')).toHaveCount(0);
  await expect(page.getByText('Существующий товар каталога')).toHaveCount(0);
  await expect(page.getByTestId('batch-price-list-link')).toHaveAttribute('href', '/seller/price-list');

  // Per-row client validation before submit.
  await page.getByTestId('batch-submit').click();
  const row0 = page.getByTestId('batch-item-0');
  await expect(row0.getByRole('alert').first()).toBeVisible();
  await expect(row0.getByLabel('Товар', { exact: true })).toHaveAttribute('aria-invalid', 'true');

  // Catalog autocomplete with opaque white dropdown, z-index 40, and >= 44px option height.
  await row0.getByLabel('Товар', { exact: true }).fill('Бар');
  const suggestionMenu = row0.getByRole('listbox');
  await expect(suggestionMenu).toBeVisible();
  const menuStyle = await suggestionMenu.evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, zIndex: Number(s.zIndex) };
  });
  expect(menuStyle.bg).toBe('rgb(255, 255, 255)');
  expect(menuStyle.zIndex).toBeGreaterThanOrEqual(40);
  const firstOption = suggestionMenu.getByRole('option', { name: 'Баранина', exact: true });
  const optionBox = await firstOption.boundingBox();
  expect(optionBox?.height).toBeGreaterThanOrEqual(44);
  await firstOption.click();
  await expect(row0.getByLabel('Товар', { exact: true })).toHaveValue('Баранина');

  // UI-19-02 & UI-19-03: dirty-exit guard protects Back and /seller/price-list navigation
  await page.getByTestId('batch-price-list-link').click();
  const discard = page.getByRole('alertdialog');
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Продолжить правку', exact: true }).click();
  await expect(discard).toHaveCount(0);
  await expect(row0.getByLabel('Товар', { exact: true })).toHaveValue('Баранина');
  await expect(page).toHaveURL(/\/seller\/batch$/);

  // Two-row server PRODUCT_NOT_FOUND highlights the exact offending row (index 1).
  await row0.getByLabel('Цена, ₸').fill('4500');
  const row1 = page.getByTestId('batch-item-1');
  await row1.getByLabel('Товар', { exact: true }).fill('Неизвестный товар');
  await row1.getByLabel('Цена, ₸').fill('1200');
  await page.getByTestId('batch-submit').click();
  await expect(row1.getByRole('alert')).toContainText('Такого товара нет в каталоге');

  // Removing row 2 leaves 1 row and routes submit to POST /api/seller/change-sets.
  await page.getByTestId('batch-remove-1').click();
  await expect(page.getByTestId('batch-item-1')).toHaveCount(0);
  await page.getByTestId('batch-submit').click();
  await expect(page).toHaveURL(new RegExp(`/seller/change-sets/${id(801)}$`));
  expect(requests.at(-1)?.url).toBe('/api/seller/change-sets');

  // Responsive zero-overflow check across 360x640, 390x844, 320px + 200%, 1280x800.
  for (const vp of [
    { width: 360, height: 640, zoom: false },
    { width: 390, height: 844, zoom: false },
    { width: 320, height: 800, zoom: true },
    { width: 1280, height: 800, zoom: false },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/seller/batch');
    if (vp.zoom) {
      await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
    }
    await expect(page.getByTestId('batch-item-0')).toBeVisible();
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(fits, `overflow at ${vp.width}x${vp.height} zoom=${vp.zoom}`).toBe(true);
  }
});
