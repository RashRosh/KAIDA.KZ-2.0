import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseLanguageInMore, morePhone, setLocaleCookie } from './buyer-helpers';

const captureDir = process.env.HELP_SCREENSHOT_DIR;
if (captureDir) test.use({ deviceScaleFactor: 2 });

const russianHeadings = ['Поиск и сравнение', 'Актуальность 7 дней', 'Связь и маршрут', 'Сохранённое'];
const russianCopy = [
  'KAIDA.KZ помогает найти, где купить нужный товар поблизости. Введите название товара и сравните предложения продавцов: цену за указанную единицу, фасовку, место продажи и время последнего подтверждения. Расстояние показывается, когда вы разрешили доступ к геолокации.',
  'Цену и наличие подтверждает продавец. Отметка на карточке показывает, когда он обновил данные. Если подтверждение не обновлялось семь дней, предложение исчезает из поиска и раздела «Рядом».',
  'Перед поездкой можно позвонить продавцу или написать ему в доступный мессенджер, а также открыть все товары выбранной точки. Кнопка «Построить маршрут» помогает добраться до торговой точки.',
  'Сохраняйте нужные предложения сердечком. Если сохранённое предложение станет недоступным, это будет честно отмечено в разделе «Сохранённое».',
];

test('a guest opens help from More and returns through browser history', async ({ page }) => {
  await page.goto('/more?from=help-test');
  await expect(page.getByRole('button', { name: /^Войти/ })).toBeVisible();
  await expect(page.getByTestId('buyer-more-help')).toHaveAccessibleName('Как работает KAIDA');
  await page.getByTestId('buyer-more-help').click();
  await expect(page).toHaveURL(/\/more\/help$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Как работает KAIDA' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(russianHeadings);
  await expect(page.getByRole('main').locator('p')).toHaveText(russianCopy);
  await expect(page.getByRole('main')).not.toContainText(/доставк|оплат|гаранти|уведомлен/i);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByRole('link', { name: 'Назад', exact: true }).click();
  await expect(page).toHaveURL(/\/more\?from=help-test$/);
});

test('a direct visit falls back to More and the primary link opens Search', async ({ page, baseURL }) => {
  await page.goto('/more/help');
  const back = page.getByTestId('buyer-help-back');
  await page.keyboard.press('Tab');
  await expect(back).toBeFocused();
  await expect(back).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/more$/);
  await page.getByTestId('buyer-more-help').click();
  await expect(page.getByTestId('buyer-help-to-search')).toHaveAccessibleName('К поиску');
  await page.getByTestId('buyer-help-to-search').click();
  await expect(page).toHaveURL(new URL('/', baseURL).href);
});

test('a signed-in buyer can read the same help', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'mobile' ? '+77000995181' : '+77000995182';
  const requested = await page.request.post('/api/auth/otp/request', { data: { phone } });
  expect(requested.ok()).toBe(true);
  const { challenge, delivery } = await requested.json();
  const verified = await page.request.post('/api/auth/otp/verify', {
    data: { challengeId: challenge.id, code: delivery.code },
  });
  expect(verified.ok()).toBe(true);

  try {
    await page.goto('/more');
    await expect(page.getByText(morePhone(phone), { exact: true })).toBeVisible();
    await page.getByTestId('buyer-more-help').click();
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(russianHeadings);
    await expect(page.getByRole('main').locator('p')).toHaveText(russianCopy);
  } finally {
    await page.request.post('/api/auth/logout');
  }
});

test('the language switch translates the entry, all help sections and both actions', async ({ page }) => {
  await chooseLanguageInMore(page, 'Қазақша');
  const entry = page.getByRole('link', { name: 'KAIDA қалай жұмыс істейді', exact: true });
  await entry.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('KAIDA қалай жұмыс істейді');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Іздеу және салыстыру', 'Өзектілік мерзімі — 7 күн', 'Байланыс және маршрут', 'Таңдаулы',
  ]);
  await expect(page.getByRole('main').locator('p')).toHaveText([
    /Орналасқан жеріңізді анықтауға рұқсат берсеңіз/,
    /Растау жеті күн бойы жаңартылмаса.*«Маңайда»/,
    /«Маршрут құру» түймесі/,
    /Сақталған ұсыныс қолжетімсіз.*«Таңдаулы»/,
  ]);
  await expect(page.getByTestId('buyer-help-to-search')).toHaveAccessibleName('Іздеуге');
  await page.getByRole('link', { name: 'Артқа', exact: true }).click();
  await expect(entry).toBeVisible();
});

async function expectTouchTarget(target: Locator, size = 44) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(size);
  expect(box?.height).toBeGreaterThanOrEqual(size);
}

async function expectNoOverflow(page: Page, width: number, selector: string) {
  const geometry = await page.evaluate((copySelector) => {
    const root = document.documentElement;
    return {
      width: window.innerWidth,
      overflow: Math.max(0, root.scrollWidth - root.clientWidth),
      exceedsViewport: root.scrollWidth > window.innerWidth,
      clipped: [...document.querySelectorAll(copySelector)].filter((element) => (
        element.scrollWidth > element.clientWidth + 1
        || element.scrollHeight > element.clientHeight + 1
        || element.getBoundingClientRect().right > window.innerWidth
      )).map((element) => element.textContent),
    };
  }, selector);
  expect(geometry).toEqual({ width, overflow: 0, exceedsViewport: false, clipped: [] });
}

for (const locale of ['ru', 'kk'] as const) {
  test(`More and help fit narrow and enlarged text in ${locale}`, async ({ context, page }, testInfo) => {
    await setLocaleCookie(context, locale);
    for (const width of [360, 320]) {
      for (const path of ['/more', '/more/help']) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(path);
        const enlarged = width === 320;
        if (enlarged) {
          await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
          await expect(page.locator('html')).toHaveCSS('font-size', '32px');
        }
        await page.evaluate(() => document.fonts.ready);

        const help = path === '/more/help';
        if (help) {
          await expectTouchTarget(page.getByTestId('buyer-help-back'), 48);
          await expectTouchTarget(page.getByTestId('buyer-help-to-search'));
          await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', enlarged ? '34px' : '17px');
          for (const paragraph of await page.getByRole('main').locator('p').all()) {
            await expect(paragraph).toHaveCSS('font-size', enlarged ? '30px' : '15px');
            await expect(paragraph).toHaveCSS('line-height', enlarged ? '45px' : '22.5px');
          }
        } else {
          const entry = page.getByTestId('buyer-more-help');
          await expectTouchTarget(entry);
          await expect(entry.locator('.ts')).toHaveCSS('font-size', '15px');
        }
        await expectNoOverflow(page, width, help ? 'header h1, main h2, main p' : 'header h1, main p, [data-testid="buyer-more-help"] .ts');

        if (captureDir && testInfo.project.name === 'mobile' && (help || locale === 'ru')) {
          await mkdir(captureDir, { recursive: true });
          const height = await page.locator('main').evaluate((main) => (
            window.innerHeight + main.scrollHeight - main.clientHeight
          ));
          await page.setViewportSize({ width, height });
          const name = `buyer-${help ? 'help' : 'more'}-${locale}-${width}${enlarged ? '-200pct' : ''}.png`;
          await page.screenshot({ path: join(captureDir, name), fullPage: true, animations: 'disabled' });
        }
      }
    }
  });
}
