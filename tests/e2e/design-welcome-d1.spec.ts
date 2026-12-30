import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { firstVisitState } from './browser-state';
import { setLocaleCookie } from './buyer-helpers';

const captureDir = process.env.WELCOME_SCREENSHOT_DIR;

test.use({
  storageState: firstVisitState,
  ...(captureDir ? { deviceScaleFactor: 2 } : {}),
});

test('first visit moves in before the routes arrive, flashes close up and lands in the honey card', async ({ page }, testInfo) => {
  if (captureDir) await page.setViewportSize({ width: 360, height: 844 });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/kaida/welcome-flight/')) requests.push(request.url());
  });
  // Stop the browser clock at the start. Decoding and network time are independent of the choreography.
  await page.clock.install({ time: new Date('2026-12-18T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-18T00:00:01Z'));
  await page.goto('/welcome');
  const live = page.locator('main.fe-live');
  const scene = page.getByTestId('welcome-flight');
  const wordmarkQ = page.locator('header [data-kaida-wordmark-q="true"]');
  const card = page.getByTestId('welcome-demo-card');
  const field = page.getByRole('searchbox');
  const photo = card.locator('img[src="/kaida/welcome-demo-honey.webp"]');

  await expect(wordmarkQ).toHaveCSS('opacity', '1');
  await expect(scene).toHaveAttribute('data-running', 'true');
  await expect(scene.locator('[data-kaida-mark]')).toBeVisible();
  await expect(card).toHaveCSS('opacity', '0');
  await page.clock.runFor(720);
  await expect(field).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Искать' })).toHaveCount(0);
  await expect(page.getByRole('search').getByText('Мёд горный')).toBeVisible();
  const roads = scene.locator('svg[data-streets]');
  const light = scene.locator('svg[data-glint]');
  const remaining = () => roads.locator('path[stroke-dashoffset]').evaluateAll((paths) =>
    paths.map((p) => Number(p.getAttribute('stroke-dashoffset'))));
  const initial = await remaining();
  expect(initial).toHaveLength(4); // two lines with white outlines
  const before = await roads.evaluate((el) => getComputedStyle(el).transform);
  await page.clock.runFor(368);
  expect(await roads.evaluate((el) => getComputedStyle(el).transform)).not.toBe(before);
  const inFlight = await remaining();
  expect(inFlight.every((n, i) => n > 0 && n < initial[i])).toBe(true);
  await expect(light).toHaveCSS('opacity', '0');
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'welcome-flight-ru-360.png') });
  }

  // Advance one frame at a time while new views are decoded with the real browser clock.
  const advanceTo = (element: typeof light) => expect.poll(async () => {
    await page.clock.runFor(16);
    return Number(await element.evaluate((el) => getComputedStyle(el).opacity));
  }, { intervals: [16] });
  await advanceTo(light).toBeGreaterThan(0.68);
  expect((await remaining()).every((n, i) => n < inFlight[i])).toBe(true);
  await advanceTo(scene.locator('img')).toBe(1);
  await expect(card).toHaveCSS('opacity', '0');
  await page.clock.runFor(592);
  const landing = await scene.locator('img').boundingBox();
  const target = await photo.boundingBox();
  for (const prop of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(landing![prop] - target![prop])).toBeLessThan(2);
  }
  await page.clock.runFor(800);
  await page.clock.resume();
  await expect(live).toHaveCount(0);
  await expect(scene).toHaveCount(0);
  await expect(field).toHaveAttribute('placeholder', 'Что ищете?');
  await expect(wordmarkQ).toHaveCSS('opacity', '1');
  await expect(card).toBeVisible();
  await expect(card).toHaveCSS('opacity', '1');
  for (const text of ['Мёд горный', /3\s800 ₸ \/ 500 г/, 'Пример предложения', '1,8 км · по прямой']) {
    await expect(card).toContainText(text);
  }
  await expect(card).not.toContainText('15 мин');
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(card.getByTestId('welcome-demo-badge')).toHaveText('Пример предложения');
  await expect(page.getByRole('button', { name: /Повторить|Посмотреть ещё раз/ })).toHaveCount(0);
  await expect(page.locator('[data-contact-channel="telegram"], [aria-label*="Telegram" i], img[src*="24ad95a4b3664ef668a9dad80a7f425a"], a[href*="t.me/"]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('kaida_fe_demo_seen'))).toBe('1');

  expect(requests.length).toBeGreaterThan(0);
  requests.length = 0;
  await page.reload();
  await expect(live).toHaveCount(0);
  await expect(scene).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await expect(card).toBeVisible();
  await expect(card).toHaveCSS('opacity', '1');
  await card.click();
  await expect(card).toHaveCount(0);
  await expect(field).toBeFocused();
});

test('focus interrupts the demo and the real arrow follows the trimmed query across languages', async ({ page }, testInfo) => {
  if (captureDir) await page.setViewportSize({ width: 360, height: 844 });
  await page.goto('/welcome');
  const field = page.getByRole('searchbox');
  const arrow = page.getByRole('button', { name: 'Искать' });
  await expect(page.locator('main.fe-live')).toHaveCount(1);
  await field.focus();
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);
  await expect(page.getByTestId('welcome-flight')).toHaveCount(0);
  await expect(page.locator('header [data-kaida-wordmark-q="true"]')).toHaveCSS('opacity', '1');
  await expect(arrow).toHaveCount(0);
  await field.fill('  ');
  await expect(arrow).toHaveCount(0);
  await field.fill('мёд');
  await expect(arrow).toBeVisible();

  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'welcome-typing-ru-360.png') });
  }

  await page.getByRole('button', { name: 'Қазақша' }).click();
  await expect(page.getByRole('button', { name: 'Қазақша' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Керек тауарды');
  await expect(field).toHaveValue('мёд');
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole('button', { name: 'Русский' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(field).toHaveValue('мёд');
  await expect(page).toHaveURL(/\/welcome$/);
});

test('media failure leaves a usable static example and tapping the example focuses search', async ({ page }) => {
  await page.route('**/kaida/welcome-flight/*.webp', (route) => route.abort());
  const request = page.waitForRequest('**/kaida/welcome-flight/*.webp');
  await page.goto('/welcome');
  await request;
  const card = page.getByTestId('welcome-demo-card');
  await expect(page.getByTestId('welcome-flight')).toHaveCount(0);
  await expect(card).toHaveCSS('opacity', '1');
  await card.click();
  const field = page.getByRole('searchbox');
  await expect(field).toBeFocused();
  await field.pressSequentially('сыр');
  await expect(field).toHaveValue('сыр');
  await expect(page.getByRole('button', { name: 'Искать' })).toBeVisible();
});

test('the first keystroke wins even if the flight is still loading', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/kaida/welcome-flight/*.webp', async (route) => {
    await held;
    await route.abort();
  });
  const request = page.waitForRequest('**/kaida/welcome-flight/*.webp');
  await page.goto('/welcome');
  await request;
  const field = page.getByRole('searchbox');
  await field.pressSequentially('м');
  release();
  await expect(page.getByTestId('welcome-flight')).toHaveCount(0);
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);
  await expect(field).toHaveValue('м');
  await expect(page.getByRole('button', { name: 'Искать' })).toBeVisible();
});

test('tapping the moving scene in Kazakh opens an empty search without replaying', async ({ page, context }) => {
  await setLocaleCookie(context, 'kk');
  await page.goto('/welcome');
  const scene = page.getByTestId('welcome-flight');
  await expect(scene).toHaveAttribute('data-running', 'true');
  await expect(page.getByRole('search').getByText('Тау балы')).toBeVisible();
  await scene.click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(scene).toHaveCount(0);
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);
});

test('all four buyer tabs are available from First Entry', async ({ page }) => {
  for (const [name, destination] of [
    ['Поиск', '/'],
    ['Рядом', '/nearby'],
    ['Сохранённое', '/favourites'],
    ['Ещё', '/more'],
  ]) {
    await page.goto('/welcome');
    const nav = page.getByRole('navigation', { name: 'Основная навигация' });
    await expect(nav.getByRole('link')).toHaveText(['Поиск', 'Рядом', 'Сохранённое', 'Ещё']);
    await expect(nav.getByRole('link', { name: 'Поиск' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new URL(destination, page.url()).href);
  }
});

test('a search result without a photo shows the canonical slanted mark', async ({ page }, testInfo) => {
  if (captureDir) await page.setViewportSize({ width: 360, height: 844 });
  await page.goto(`/?${new URLSearchParams({ q: 'баранина' })}`);
  const card = page.getByRole('article', { name: 'Баранина', exact: true }).first();
  await expect(card).toBeVisible();
  await expect(card.locator('img')).toHaveCount(0);
  const mark = card.locator('.i-logo');
  await expect(mark).toBeVisible();
  await expect(mark).toHaveCSS('mask-image', /30\.87(?:%20| )45\.64/);

  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'search-slanted-mark-ru-360.png') });
  }
});

for (const locale of ['ru', 'kk'] as const) {
  test(`the ${locale} static card and controls fit 360px and 320px with 200% text`, async ({ page, context }, testInfo) => {
    const media: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/kaida/welcome-flight/')) media.push(request.url());
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setLocaleCookie(context, locale);

    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/welcome');
      if (width === 320) {
        await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
        await expect(page.locator('html')).toHaveCSS('font-size', '32px');
      }

      const card = page.getByTestId('welcome-demo-card');
      await expect(card).toContainText(locale === 'ru' ? 'Мёд горный' : 'Тау балы');
      await expect(page.locator('main.fe-live')).toHaveCount(0);
      await expect(page.getByTestId('welcome-flight')).toHaveCount(0);
      await expect(card).toHaveCSS('opacity', '1');
      expect(media).toEqual([]);

      const dimensions = await page.evaluate(() => {
        const root = document.documentElement;
        const blocks = document.querySelectorAll('header, h1, main p, [data-testid="welcome-demo-card"], nav a');
        return {
          overflow: Math.max(0, root.scrollWidth - root.clientWidth),
          fitsViewport: root.scrollWidth <= window.innerWidth,
          clipped: Array.from(blocks).filter((el) => el.scrollWidth > el.clientWidth + 1
            || el.getBoundingClientRect().right > window.innerWidth).map((el) => el.textContent),
        };
      });
      expect(dimensions).toEqual({ overflow: 0, fitsViewport: true, clipped: [] });
      for (const control of await page.locator('header button, input[type="search"], a[href="/seller"], nav a').all()) {
        const rect = await control.boundingBox();
        expect(Math.round(rect?.width ?? 0)).toBeGreaterThanOrEqual(44);
        expect(Math.round(rect?.height ?? 0)).toBeGreaterThanOrEqual(44);
      }

      if (captureDir && testInfo.project.name === 'mobile') {
        const suffix = width === 320 ? '320-200pct' : '360';
        // Keep the 320px text-scale check at phone height, then fit the entire scrollable card in the capture.
        if (width === 320) {
          const extraHeight = await page.locator('main').evaluate((main) => main.scrollHeight - main.clientHeight);
          await page.setViewportSize({ width, height: 844 + extraHeight });
        }
        await page.screenshot({ path: join(captureDir, `welcome-final-${locale}-${suffix}.png`), fullPage: true });
      }
    }
  });
}
