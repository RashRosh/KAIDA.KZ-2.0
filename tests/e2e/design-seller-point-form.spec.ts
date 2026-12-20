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
    hoursNeedReview: false,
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
  await page.addStyleTag({
    content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>form.body{overflow:visible!important;flex:none}',
  });
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: 'disabled' });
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
  const manualGeoBtn = page.getByRole('button', { name: /Заполнить вручную/ });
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
