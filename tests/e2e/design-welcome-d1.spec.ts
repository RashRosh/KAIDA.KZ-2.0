import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { firstVisitState } from './browser-state';
import { setLocaleCookie } from './buyer-helpers';

const captureDir = process.env.WELCOME_SCREENSHOT_DIR;

test.use({
  storageState: firstVisitState,
  ...(captureDir ? { deviceScaleFactor: 2 } : {}),
});

test('first visit plays the radar and reveals the honey card, then stays still on reload', async ({ page }, testInfo) => {
  if (captureDir) await page.setViewportSize({ width: 360, height: 844 });
  await page.goto('/welcome');
  const live = page.locator('main.fe-live');
  const loader = page.getByTestId('welcome-loader-stage');
  const flyingMark = page.getByTestId('welcome-flying-mark');
  const wordmarkQ = page.locator('header [data-kaida-wordmark-q="true"]');
  const card = page.getByTestId('welcome-demo-card');
  const field = page.getByRole('searchbox');

  await expect(live).toHaveCount(1);
  await expect(wordmarkQ).toHaveCSS('opacity', '0');
  await expect(field).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Искать' })).toHaveCount(0);

  // Wait for radar phase (after arrow launch spin-morph) and verify `?` is centered inside the glass tile.
  await expect(page.locator('main[data-demo-phase="radar"]')).toHaveCount(1, { timeout: 5000 });
  await expect(loader).toBeVisible();
  await page.waitForTimeout(450);
  const centerDelta = await loader.evaluate((el) => {
    const tile = el.firstElementChild as HTMLElement | null;
    const svg = tile?.querySelector('svg[data-kaida-mark="true"]');
    if (!tile || !svg) return null;
    const tr = tile.getBoundingClientRect();
    const sr = svg.getBoundingClientRect();
    return {
      dx: Math.abs((sr.left + sr.width / 2) - (tr.left + tr.width / 2)),
      dy: Math.abs((sr.top + sr.height / 2) - (tr.top + tr.height / 2)),
    };
  });
  expect(centerDelta).not.toBeNull();
  expect(centerDelta!.dx).toBeLessThanOrEqual(4);
  expect(centerDelta!.dy).toBeLessThanOrEqual(4);

  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'welcome-loader-ru-360.png') });
  }

  // Wait for fly phase where `?` follows the smooth quadratic Bézier arc up into `kaida?`.
  await expect(flyingMark).toBeAttached({ timeout: 6000 });

  // Verify the final keyframe of the arc flight lands within 1.5px of the real `?` path in `KaidaWordmark`.
  const landingError = await page.evaluate(async () => {
    const fly = document.querySelector('[data-testid="welcome-flying-mark"]');
    const q = document.querySelector('header [data-kaida-wordmark-q="true"]');
    if (!fly || !q) return null;
    const anim = fly.getAnimations()[0];
    if (!anim) return null;
    const prevTime = anim.currentTime;
    const duration = Number(anim.effect?.getTiming().duration ?? 0);
    anim.pause();
    anim.currentTime = duration;
    await anim.ready;
    const fr = fly.getBoundingClientRect();
    const qr = q.getBoundingClientRect();
    if (typeof prevTime === 'number') anim.currentTime = prevTime;
    anim.play();
    return {
      dx: Math.abs(fr.left - qr.left),
      dy: Math.abs(fr.top - qr.top),
      dw: Math.abs(fr.width - qr.width),
      dh: Math.abs(fr.height - qr.height),
    };
  });
  expect(landingError).not.toBeNull();
  expect(landingError!.dx).toBeLessThanOrEqual(1.5);
  expect(landingError!.dy).toBeLessThanOrEqual(1.5);
  expect(landingError!.dw).toBeLessThanOrEqual(1.5);
  expect(landingError!.dh).toBeLessThanOrEqual(1.5);

  if (captureDir && testInfo.project.name === 'mobile') {
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(captureDir, 'welcome-flight-ru-360.png') });
  }

  await expect(live).toHaveCount(0, { timeout: 8000 });
  await expect(loader).toHaveCount(0);
  await expect(flyingMark).toHaveCount(0);
  await expect(wordmarkQ).toHaveCSS('opacity', '1');
  await expect(card).toBeVisible();
  await expect(card).toHaveCSS('opacity', '1');
  for (const text of ['Мёд горный', /3\s800 ₸ \/ 500 г/, '15 мин', '1,8 км · по прямой']) {
    await expect(card).toContainText(text);
  }
  const photo = card.locator('img[src="/kaida/welcome-demo-honey.webp"]');
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByText(/Пример/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Повторить|Посмотреть ещё раз/ })).toHaveCount(0);
  await expect(page.locator('[data-contact-channel="telegram"], [aria-label*="Telegram" i], img[src*="24ad95a4b3664ef668a9dad80a7f425a"], a[href*="t.me/"]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('kaida_fe_demo_seen'))).toBe('1');

  await page.reload();
  await expect(live).toHaveCount(0);
  await expect(loader).toHaveCount(0);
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
  await expect(page.getByTestId('welcome-loader-stage')).toHaveCount(0);
  await expect(page.getByTestId('welcome-flying-mark')).toHaveCount(0);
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
      await expect(page.getByTestId('welcome-loader-stage')).toHaveCount(0);
      await expect(card).toHaveCSS('opacity', '1');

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
