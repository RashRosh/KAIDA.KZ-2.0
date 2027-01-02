import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { setLocaleCookie } from './buyer-helpers';

const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const captureDir = process.env.PWA_SCREENSHOT_DIR;

async function mockSellerSession(page: Page) {
  await page.route('**/api/auth/me*', (route) =>
    route.fulfill({ json: { authenticated: true, user: { id: 'p0000000-0000-4000-8000-000000000001', phone: '+77011112233', role: 'seller' } } }),
  );
  await page.route('**/api/push/public-key*', (route) =>
    route.fulfill({ json: { publicKey: null } }),
  );
}

async function dispatchBeforeInstallPrompt(page: Page, outcome: 'accepted' | 'dismissed' = 'accepted') {
  await page.evaluate((choiceOutcome) => {
    (window as unknown as { __pwaPromptCalls?: number }).__pwaPromptCalls = 0;
    const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      platforms: string[];
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    };
    event.platforms = ['web'];
    event.prompt = async () => {
      const w = window as unknown as { __pwaPromptCalls: number };
      w.__pwaPromptCalls += 1;
    };
    event.userChoice = Promise.resolve({ outcome: choiceOutcome, platform: 'web' });
    window.dispatchEvent(event);
  }, outcome);
}

async function expectZeroHorizontalOverflow(page: Page, expectedWidth: number) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.innerWidth).toBe(expectedWidth);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
}

test('manifest, icons, and single /sw.js are served with valid headers and zero cache logic', async ({ page, request }) => {
  const manifestRes = await request.get('/manifest.webmanifest');
  expect(manifestRes.status()).toBe(200);
  expect(manifestRes.headers()['content-type']).toContain('application/manifest+json');

  const manifest = await manifestRes.json();
  expect(manifest).toMatchObject({
    id: '/',
    start_url: '/',
    scope: '/',
    name: 'ASTAP',
    short_name: 'ASTAP',
    display: 'standalone',
    background_color: '#F3F5F8',
    theme_color: '#9900CC',
  });
  expect(manifest.description).toBeTruthy();
  expect(manifest.icons).toEqual([
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);

  const iconChecks = [
    { url: '/icons/icon-192.png', type: 'image/png' },
    { url: '/icons/icon-512.png', type: 'image/png' },
    { url: '/icons/icon-maskable-512.png', type: 'image/png' },
    { url: '/icons/apple-touch-icon.png', type: 'image/png' },
    { url: '/icons/favicon-32.png', type: 'image/png' },
    { url: '/icons/icon.svg', type: 'image/svg+xml' },
  ];

  for (const icon of iconChecks) {
    const res = await request.get(icon.url);
    expect(res.status(), icon.url).toBe(200);
    expect(res.headers()['content-type'], icon.url).toContain(icon.type);
    expect((await res.body()).byteLength, icon.url).toBeGreaterThan(0);
  }

  // Verify every icon decodes cleanly in Chromium.
  await page.goto('/more');
  const loadedIcons = await page.evaluate(async (urls) => {
    const results: Array<{ url: string; ok: boolean; w: number; h: number }> = [];
    for (const url of urls) {
      const result = await new Promise<{ url: string; ok: boolean; w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ url, ok: img.complete && img.naturalWidth > 0, w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve({ url, ok: false, w: 0, h: 0 });
        img.src = url;
      });
      results.push(result);
    }
    return results;
  }, iconChecks.map((i) => i.url));
  for (const item of loadedIcons) {
    expect(item.ok, item.url).toBe(true);
  }

  const swRes = await request.get('/sw.js');
  expect(swRes.status()).toBe(200);
  expect(swRes.headers()['content-type']).toContain('javascript');
  expect(swRes.headers()['cache-control']).toContain('no-cache');
  const swBody = await swRes.text();
  expect(swBody).toContain("addEventListener('push'");
  expect(swBody).toContain("addEventListener('notificationclick'");
  expect(swBody).not.toMatch(/\bcaches\b|cacheStorage|addEventListener\s*\(\s*['"]fetch['"]/i);
});

test('head metadata and Chromium CDP installability pass with zero errors', async ({ page, context }) => {
  await mockSellerSession(page);

  for (const route of ['/', '/more', '/seller/more']) {
    await page.goto(route);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/icons/apple-touch-icon.png');
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#9900CC');
  }

  // Real Chromium CDP check on `/`
  await page.goto('/');
  const cdp = await context.newCDPSession(page);
  const appManifest = await cdp.send('Page.getAppManifest');
  expect(appManifest.errors).toEqual([]);
  expect(appManifest.url).toMatch(/\/manifest\.webmanifest$/);
  expect(appManifest.data).toBeTruthy();

  const installability = await cdp.send('Page.getInstallabilityErrors');
  expect(installability.installabilityErrors).toEqual([]);
});

test('beforeinstallprompt shows install row in /more and /seller/more (RU & KK), triggers prompt, and hides after appinstalled', async ({ page, context }, testInfo) => {
  await mockSellerSession(page);

  // Hidden by default when no prompt has fired on non-iOS browser.
  await page.goto('/more');
  await expect(page.getByTestId('pwa-install-row')).toHaveCount(0);

  // Captured on `/` and preserved when navigating to `/more`.
  await page.goto('/');
  await dispatchBeforeInstallPrompt(page, 'accepted');
  await page.getByRole('link', { name: 'Профиль' }).click();
  await expect(page).toHaveURL(/\/more$/);

  const buyerRow = page.getByTestId('pwa-install-row');
  await expect(buyerRow).toBeVisible();
  await expect(buyerRow).toContainText('Установить ASTAP');

  if (captureDir && testInfo.project.name === 'mobile') {
    await mkdir(captureDir, { recursive: true });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(captureDir, 'more-install-row-ru-360.png'), animations: 'disabled' });
  }

  await buyerRow.click();
  const promptCalls = await page.evaluate(() => (window as unknown as { __pwaPromptCalls: number }).__pwaPromptCalls);
  expect(promptCalls).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(page.getByTestId('pwa-install-row')).toHaveCount(0);

  // Kazakh locale on /seller/more
  await setLocaleCookie(context, 'kk');
  await page.goto('/seller/more');
  await expect(page.getByTestId('pwa-install-row')).toHaveCount(0);
  await dispatchBeforeInstallPrompt(page, 'dismissed');

  const sellerRow = page.getByTestId('pwa-install-row');
  await expect(sellerRow).toBeVisible();
  await expect(sellerRow).toContainText('ASTAP қолданбасын орнату');
  await sellerRow.click();
  const sellerPromptCalls = await page.evaluate(() => (window as unknown as { __pwaPromptCalls: number }).__pwaPromptCalls);
  expect(sellerPromptCalls).toBe(1);
  await expect(page.getByTestId('pwa-install-row')).toHaveCount(0);
});

test('install row is hidden in standalone display mode even with iOS UA or beforeinstallprompt', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    userAgent: IOS_SAFARI_UA,
    viewport: { width: 390, height: 844 },
  });
  await setLocaleCookie(context, 'ru');
  const page = await context.newPage();
  await page.addInitScript(() => {
    const origMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      if (query === '(display-mode: standalone)') {
        return {
          matches: true,
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        } as MediaQueryList;
      }
      return origMatchMedia(query);
    };
  });
  await mockSellerSession(page);

  for (const route of ['/more', '/seller/more']) {
    await page.goto(route);
    await dispatchBeforeInstallPrompt(page, 'accepted');
    await expect(page.getByTestId('pwa-install-row')).toHaveCount(0);
  }

  await context.close();
});

test('iOS Safari shows install row and accessible Share -> Add to Home Screen instructions in RU & KK without overflow', async ({ browser, baseURL }, testInfo) => {
  const context = await browser.newContext({
    baseURL,
    userAgent: IOS_SAFARI_UA,
    viewport: { width: 360, height: 800 },
  });
  const page = await context.newPage();
  await mockSellerSession(page);

  const locales = [
    {
      locale: 'ru' as const,
      label: 'Установить ASTAP',
      instructions: 'Нажмите «Поделиться» внизу экрана → «На экран „Домой“»',
      closeLabel: 'Закрыть',
    },
    {
      locale: 'kk' as const,
      label: 'ASTAP қолданбасын орнату',
      instructions: 'Төмендегі «Бөлісу» белгішесін басыңыз → «Басты экранға қосу»',
      closeLabel: 'Жабу',
    },
  ];

  for (const { locale, label, instructions, closeLabel } of locales) {
    await setLocaleCookie(context, locale);
    for (const route of ['/more', '/seller/more']) {
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto(route);

      const row = page.getByTestId('pwa-install-row');
      await expect(row).toBeVisible();
      await expect(row).toContainText(label);
      await expect(row).toHaveAttribute('aria-expanded', 'false');

      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      const panel = page.getByTestId('pwa-ios-instructions');
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(instructions);

      const closeBtn = page.getByTestId('pwa-ios-close');
      await expect(closeBtn).toHaveAccessibleName(closeLabel);
      const closeBox = await closeBtn.boundingBox();
      expect(closeBox?.width).toBeGreaterThanOrEqual(44);
      expect(closeBox?.height).toBeGreaterThanOrEqual(44);

      if (captureDir && testInfo.project.name === 'mobile' && locale === 'ru' && route === '/more') {
        await mkdir(captureDir, { recursive: true });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(captureDir, 'more-ios-instructions-ru-360.png'), animations: 'disabled' });
      }
      if (captureDir && testInfo.project.name === 'mobile' && locale === 'ru' && route === '/seller/more') {
        await mkdir(captureDir, { recursive: true });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(captureDir, 'seller-more-ios-instructions-ru-360.png'), animations: 'disabled' });
      }

      for (const width of [320, 360, 1366]) {
        await page.setViewportSize({ width, height: 800 });
        await expectZeroHorizontalOverflow(page, width);
      }

      await closeBtn.click();
      await expect(panel).toHaveCount(0);
      await expect(row).toHaveAttribute('aria-expanded', 'false');
      await expect(row).toBeFocused();
    }
  }

  await context.close();
});
