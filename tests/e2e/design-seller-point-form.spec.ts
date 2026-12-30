import { expect, test, type Page } from '@playwright/test';

// E7 (docs/slices/design-seller-point-form/SLICE_CONTRACT.md): SellerTradingPoints form (new & edit),
// AddressSuggestionInput, PointContactsFields, PointContactStatus, OpeningHoursFields, and manual geo sheet
// in the new seller cabinet design (mobile RU, 360 px & 320 px + 200%).

const id = (n: number) => `e7000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const point1 = {
  id: id(101),
  name: 'Павильон 12 · Зелёный базар',
  addressText: 'ул. Жибек Жолы, 53',
  type: 'market' as const,
  geo: { latitude: 43.2641, longitude: 76.9532 },
};

const pointDetails = [
  {
    locationId: point1.id,
    contacts: {
      phone: { e164: '+77012223344', verified: false },
      whatsapp: { e164: '+77011112233', verified: true },
      telegram: 'almaty_fresh',
      telegramLinked: true,
    },
    openingHours: {
      timeZone: 'Asia/Almaty',
      days: {
        mon: { kind: 'intervals', intervals: [{ open: '09:00', close: '19:00' }] },
        tue: { kind: 'intervals', intervals: [{ open: '09:00', close: '19:00' }] },
        wed: { kind: 'intervals', intervals: [{ open: '09:00', close: '19:00' }] },
        thu: { kind: 'intervals', intervals: [{ open: '09:00', close: '19:00' }] },
        fri: { kind: 'intervals', intervals: [{ open: '09:00', close: '19:00' }] },
        sat: { kind: 'intervals', intervals: [{ open: '10:00', close: '17:00' }] },
        sun: { kind: 'closed' },
      },
    },
    openingHoursNeedsReview: false,
  },
];

async function mockSellerPoints(page: Page) {
  await page.route('**/api/auth/me*', (route) =>
    route.fulfill({ json: { authenticated: true, user: { id: id(900), phone: '+77011112233', role: 'seller' } } }),
  );
  await page.route('**/api/seller/me*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point1] } } }),
  );
  await page.route('**/api/seller/points/details*', (route) =>
    route.fulfill({ json: { points: pointDetails } }),
  );
  // seller-tg-contact: the Seller's bot-linked Telegram (the block with its switch and actions is part of the layout check).
  await page.route('**/api/seller/telegram-contact', (route) =>
    route.fulfill({ json: { telegram: { status: 'linked', username: 'almaty_fresh', checkedAt: '2026-12-20T08:00:00.000Z', botAvailable: true } } }),
  );
  await page.route('**/api/seller/address-suggestions*', (route) =>
    route.fulfill({
      json: {
        suggestions: [
          {
            id: id(301),
            displayName: 'ТД Адем',
            addressText: 'Шоссе Северное кольцо, 3, Алматы',
            kind: 'marketplace',
            latitude: 43.2974,
            longitude: 76.9068,
          },
        ],
      },
    }),
  );
}

async function assertNoClipping(page: Page) {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    const roots = [
      document.querySelector('header.bar'),
      document.querySelector('form.body'),
      document.querySelector('.foot'),
      document.querySelector('[role="dialog"]'),
    ].filter(Boolean) as Element[];
    for (const root of roots) {
      for (const el of root.querySelectorAll('h1, h2, h3, p, button, a, label, span')) {
        if (el.classList.contains('vh')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > window.innerWidth + 1) {
          problems.push(`right edge overflow on ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}"): ${rect.right} > ${window.innerWidth}`);
        }
        const style = getComputedStyle(el);
        const clips = style.overflowX === 'hidden' || style.overflow === 'hidden';
        if (clips && el.scrollWidth > el.clientWidth + 1) {
          problems.push(`clipped text on ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}"): ${el.scrollWidth} > ${el.clientWidth}`);
        }
      }
    }
    return problems;
  });
  expect(issues).toEqual([]);
}

async function capture(page: Page, info: { outputPath: (name: string) => string }, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const fullPage = await page.addStyleTag({
    content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>form.body{overflow:visible!important;flex:none}',
  });
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: 'disabled' });
  await fullPage.evaluate((style) => style.parentNode?.removeChild(style));
}

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'E7 UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('E7 New point form: address suggestions >= 44 px, selected card, contacts, 52 px save CTA at 360 px', async ({ page }, info) => {
  await mockSellerPoints(page);
  await page.goto('/seller/points');

  await page.getByRole('button', { name: 'Добавить торговую точку' }).click();
  await expect(page.getByLabel('Название для покупателей')).toBeVisible();

  await page.getByLabel('Название для покупателей').fill('Бутик 5 · Адем');
  const addrInput = page.locator('#trading-location-address');
  await addrInput.fill('Адем');

  const option = page.getByRole('option', { name: /ТД Адем/ });
  await expect(option).toBeVisible();
  const menu = page.getByRole('listbox');
  await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(menu).toHaveCSS('overflow-y', 'auto');
  expect(await menu.evaluate((el) => el.getBoundingClientRect().bottom <= document.querySelector('.foot')!.getBoundingClientRect().top)).toBe(true);
  const optH = await option.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(optH)).toBeGreaterThanOrEqual(44);
  await option.click();

  await expect(page.getByText('© OpenStreetMap contributors · ODbL')).toBeVisible();

  const saveBtn = page.getByRole('button', { name: 'Сохранить' });
  await expect(saveBtn).toBeVisible();
  const saveH = await saveBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(saveH)).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e7-point-new-360');
});

test('E7 Edit point form + hours editor + manual geo sheet: tap targets >= 44/52 px and passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSellerPoints(page);
  await page.goto('/seller/points');

  await page.getByRole('button', { name: new RegExp(point1.name) }).click();
  await expect(page.getByTestId('hours-summary')).toBeVisible();

  // Check geo action row & contact verify button >= 44 px
  const manualGeoBtn = page.getByRole('button', { name: /Указать по ссылке с карты/ });
  await expect(manualGeoBtn).toBeVisible();
  const geoRowH = await manualGeoBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(geoRowH)).toBeGreaterThanOrEqual(52);

  const verifyBtn = page.getByRole('button', { name: 'Подтвердить' });
  await expect(verifyBtn).toBeVisible();
  const verifyH = await verifyBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(verifyH)).toBeGreaterThanOrEqual(44);

  // Open hours editor
  await page.getByTestId('hours-other-days').click();
  await expect(page.getByTestId('hours-editor')).toBeVisible();
  const applyH = await page.getByRole('button', { name: 'Применить' }).evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(applyH)).toBeGreaterThanOrEqual(44);

  await assertNoClipping(page);
  await capture(page, info, 'e7-point-edit-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e7-point-edit-320-200pct');

  // Manual geo sheet at 360 px and 320 px + 200%
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:16px!important}' });
  await manualGeoBtn.click();
  await page.getByText('Ввести координаты вручную').click();
  await page.getByPlaceholder('43.238949, 76.889709').fill('43.238949, 76.889709');
  await expect(page.getByTestId('manual-geo-preview')).toBeVisible();
  const confirmGeoH = await page.getByRole('button', { name: 'Подтвердить' }).last().evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(confirmGeoH)).toBeGreaterThanOrEqual(52);
  await assertNoClipping(page);
  await page.screenshot({ path: info.outputPath('e7-manual-geo-360.png'), animations: 'disabled' });

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await page.screenshot({ path: info.outputPath('e7-manual-geo-320-200pct.png'), animations: 'disabled' });
});

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  test(`Point scroll and map sheet at ${width}×${height}`, async ({ page }) => {
    await mockSellerPoints(page);
    await page.setViewportSize({ width, height });
    await page.goto('/seller/points');
    await page.getByRole('button', { name: 'Добавить торговую точку' }).click();
    const form = page.locator('form.body');
    const address = page.locator('#trading-location-address');
    await address.fill('Адем');
    const menu = page.getByRole('listbox');
    await expect(menu).toBeVisible();
    expect(await menu.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const bounds = el.closest('form')!.getBoundingClientRect();
      return rect.top >= bounds.top && rect.bottom <= bounds.bottom && rect.height >= 44;
    })).toBe(true);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(form).toHaveCSS('overflow-y', 'auto');
    await form.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    expect(await form.evaluate((el) => el.scrollTop > 0 &&
      el.lastElementChild!.getBoundingClientRect().bottom <= document.querySelector('.foot')!.getBoundingClientRect().top)).toBe(true);
    await page.getByRole('button', { name: /Указать по ссылке с карты/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Ссылка с карты').fill('https://www.google.com/maps/@43.2,76.8,17z');
    await expect(page.getByTestId('manual-geo-preview')).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 320 });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    });
    await dialog.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect.poll(() => dialog.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const close = el.querySelector('button.ib')!.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= 321 && close.top >= box.top &&
        close.bottom <= box.bottom && close.height >= 44 && close.width >= 44;
    })).toBe(true);
  });
}

test('Failed or missing point details block edits until retry, and loading never implies empty data', async ({ page }) => {
  await mockSellerPoints(page);
  let phase: 'failed' | 'missing' | 'ready' = 'failed';
  await page.route('**/api/seller/points/details*', (route) => route.fulfill({
    status: phase === 'failed' ? 503 : 200, json: { points: phase === 'ready' ? pointDetails : [] },
  }));
  await page.route('**/api/seller/drafts*', (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto('/seller/points');
  const row = page.getByTestId(`trading-point-${point1.id}`);
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('Без контактов');
  await expect(page.getByTestId(`point-products-${point1.id}`)).toHaveText('Товары точки');
  await row.click();
  const retry = page.getByTestId('point-details-retry');
  const save = page.getByRole('button', { name: 'Сохранить точку' });
  await expect(retry).toBeVisible();
  await assertNoClipping(page);
  await expect(save).toBeDisabled();
  phase = 'missing';
  await Promise.all([page.waitForResponse('**/api/seller/points/details*'), retry.click()]);
  await expect(retry).toBeVisible();
  await expect(save).toBeDisabled();
  phase = 'ready';
  await retry.click();
  await expect(save).toBeEnabled();
  await expect(page.locator('#point-phone')).toHaveValue(/701\s222\s33\s44/);
  await expect(page.getByTestId('hours-summary')).toContainText('9:00–19:00');
});

test('New point keeps a confirmed pin through retry and sends contacts and hours in the same request', async ({ page }) => {
  await mockSellerPoints(page);
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const pin = { latitude: 43.2, longitude: 76.8 };
  await page.route('**/api/seller/locations**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.endsWith('/reverse-geocode')) {
      return route.fulfill({ json: { nearest: { entryId: 'osm:n42', addressText: 'Абая, 12', latitude: 43.201, longitude: 76.802 } } });
    }
    writes.push({ path: url.pathname, body: req.postDataJSON() });
    if (writes.length === 1) return route.abort();
    return route.fulfill({ status: 201, json: { location: { ...point1, id: id(102), name: 'Мой магазин', geo: pin } } });
  });
  await page.goto('/seller/points');
  await page.getByRole('button', { name: 'Добавить торговую точку' }).click();
  await expect(page.getByTestId('chip-login-number')).toBeVisible();
  await expect(page.locator('#point-phone')).toHaveValue('');
  await page.locator('#trading-location-name').fill('Мой магазин');
  await page.getByRole('button', { name: /Указать по ссылке с карты/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ссылка с карты').fill('https://www.google.com/maps/@43.2,76.8,17z');
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  await page.getByRole('button', { name: 'Подставить этот адрес' }).click();
  await expect(page.locator('#trading-location-address')).toHaveValue('Абая, 12');
  expect(writes).toHaveLength(0);
  const save = page.getByRole('button', { name: 'Сохранить точку' });
  await save.click();
  await expect(page.getByRole('form').getByRole('alert')).toContainText('Попробуйте сохранить ещё раз');
  await save.click();
  await expect(page.getByTestId('point-created-panel')).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
  expect(writes[0]).toMatchObject({
    path: '/api/seller/locations',
    body: {
      addressDirectoryEntryId: 'osm:n42', addressText: 'Абая, 12', geo: pin,
      clientRequestId: expect.stringMatching(/^[\da-f-]{36}$/),
      details: { phone: null, whatsapp: null, openingHours: pointDetails[0].openingHours },
    },
  });
});

test('A short link needs a real resolution and a pin-only edit asks before discard', async ({ page }) => {
  await mockSellerPoints(page);
  const writes: string[] = [];
  await page.route('**/api/seller/locations/**', (route) => {
    const req = route.request();
    if (req.url().endsWith('/resolve-map-link')) {
      return route.fulfill({ json: req.postDataJSON().input.endsWith('bad')
        ? { resolved: false, reason: 'unresolved_short_link' }
        : { resolved: true, location: { latitude: 43.2, longitude: 76.8, source: 'google-maps' } } });
    }
    if (req.method() !== 'GET') writes.push(req.url());
    return route.fulfill({ json: { nearest: null, candidates: [] } });
  });
  await page.goto('/seller/points');
  const row = page.getByTestId(`trading-point-${point1.id}`);
  await row.click();
  await page.getByRole('button', { name: /Указать по ссылке с карты/ }).click();
  const dialog = page.getByRole('dialog');
  const field = dialog.getByLabel('Ссылка с карты');
  await field.fill('https://maps.app.goo.gl/bad');
  await expect(dialog.getByRole('alert')).toContainText('Не удалось открыть короткую ссылку');
  await expect(dialog.getByTestId('manual-geo-preview')).toHaveCount(0);
  await field.fill('https://maps.app.goo.gl/good');
  await expect(dialog.getByTestId('manual-geo-preview')).toBeVisible();
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(page.getByText(/В справочнике нет адреса рядом/)).toBeVisible();
  await expect(page.locator('#trading-location-address')).toHaveValue(point1.addressText);
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
  await page.keyboard.press('Escape');
  const discard = page.getByRole('alertdialog');
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Продолжить правку' }).click();
  await page.goBack();
  await expect(discard).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(discard).toHaveCount(0);
  await page.getByRole('button', { name: 'Отмена' }).click();
  await discard.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await row.click();
  await expect(page.getByRole('link', { name: 'Проверить точку на карте' })).toHaveAttribute('href', /mlat=43.2641/);
  expect(writes).toEqual([]);
});

test('GPS keeps a typed address on request, and clearing an outdated pin sends an explicit null', async ({ page }) => {
  await mockSellerPoints(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'geolocation', {
    value: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 43.2, longitude: 76.8 } } as GeolocationPosition) },
  }));
  await page.route('**/api/seller/locations/reverse-geocode*', (route) => route.fulfill({ json: {
    nearest: { entryId: 'osm:n42', addressText: 'Абая, 12', latitude: 43.201, longitude: 76.802 },
  } }));
  const writes: unknown[] = [];
  await page.route(`**/api/seller/locations/${point1.id}**`, (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { location: { ...point1, addressText: 'Абая, 14', geo: null }, details: pointDetails[0] } });
  });
  await page.goto('/seller/points');
  await page.getByTestId(`trading-point-${point1.id}`).click();
  await page.getByRole('button', { name: /Я сейчас здесь/ }).click();
  await page.getByRole('button', { name: 'Оставить мой адрес' }).click();
  const address = page.locator('#trading-location-address');
  await expect(address).toHaveValue(point1.addressText);
  await address.fill('Абая, 14');
  await expect(page.getByRole('form').getByRole('alert')).toContainText('Адрес изменён');
  await address.blur();
  await page.getByRole('button', { name: 'Сбросить точку на карте' }).click();
  await expect(page.getByRole('link', { name: 'Проверить точку на карте' })).toHaveCount(0);
  expect(writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Сохранить точку' }).click();
  await expect(page.getByTestId(`trading-point-${point1.id}`)).toContainText('Абая, 14');
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ addressText: 'Абая, 14', geo: null, details: { openingHours: pointDetails[0].openingHours } });
  expect(writes[0]).not.toHaveProperty('addressDirectoryEntryId');
});
