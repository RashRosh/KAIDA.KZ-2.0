import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { setLocaleCookie } from './buyer-helpers';

const captureDir = process.env.H1_ITALIC_SCREENSHOT_DIR;

test.use({
  ...(captureDir ? { deviceScaleFactor: 2 } : {}),
});

async function expectItalicHeading(heading: Locator, size: number, weight: number, lineHeight?: number) {
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCSS('font-style', 'italic');
  await expect(heading).toHaveCSS('font-weight', String(weight));
  await expect(heading).toHaveCSS('font-size', `${size}px`);
  if (lineHeight !== undefined) await expect(heading).toHaveCSS('line-height', `${lineHeight}px`);
}

test('buyer H1 screen headers use bold/semibold italic while product titles and prices stay upright', async ({ page }, testInfo) => {
  await setLocaleCookie(page.context(), 'ru');
  if (captureDir && testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 844 });
  const h1 = page.locator('h1').first();

  await page.goto('/welcome');
  await expectItalicHeading(h1, 26, 750);

  // 1. Search Home `/`
  await page.goto('/');
  await expectItalicHeading(h1, 22, 700, 28);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-search-home-ru-360.png') });
  }

  // 2. Nearby `/nearby`
  await page.goto('/nearby');
  await expectItalicHeading(h1, 22, 700, 28);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-nearby-ru-360.png') });
  }

  // 3. Favourites `/favourites`
  await page.goto('/favourites');
  await expectItalicHeading(h1, 22, 700, 28);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-favourites-ru-360.png') });
  }

  // 4. More and Help exercise the two header levels.
  await page.goto('/more');
  await expectItalicHeading(h1, 22, 700, 28);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-more-ru-360.png') });
  }

  await page.goto('/more/help');
  await expectItalicHeading(h1, 17, 650);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-help-ru-360.png') });
  }

  // 5. Offer detail `/offers/[id]`: top bar H1 is semibold italic; card title, card price, `#offer-title`, and offer price stay upright!
  await page.goto('/?q=%D0%B1%D0%B0%D1%80%D0%B0%D0%BD%D0%B8%D0%BD%D0%B0');
  const firstOfferLink = page.locator('article.linkcard a.stretch').first();
  await expect(firstOfferLink).toBeVisible();
  const cardTitleStyle = await page.locator('article.linkcard h3').first().evaluate((el) => getComputedStyle(el).fontStyle);
  expect(cardTitleStyle).toBe('normal');
  const cardPriceStyle = await page.locator('article.linkcard .pr').first().evaluate((el) => getComputedStyle(el).fontStyle);
  expect(cardPriceStyle).toBe('normal');

  await firstOfferLink.click();
  await expect(page).toHaveURL(/\/offers\//);
  await expectItalicHeading(h1, 17, 650);
  const offerTitleStyle = await page.locator('#offer-title').evaluate((el) => getComputedStyle(el).fontStyle);
  expect(offerTitleStyle).toBe('normal');
  const offerPrice = page.getByTestId('offer-price').locator('b').first();
  await expect(offerPrice).toHaveCSS('font-style', 'normal');
  await expect(offerPrice).toHaveCSS('font-variant-numeric', 'tabular-nums');
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-offer-ru-360.png') });
  }

  // 6. Seller guest gate has both a screen title and a login heading.
  await page.goto('/seller');
  await expectItalicHeading(h1, 22, 700, 28);
  await expectItalicHeading(page.locator('.h1'), 22, 700, 28);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-seller-ru-360.png') });
  }
});

async function expectHeadingFits(heading: Locator) {
  const geometry = await heading.evaluate(async (el) => {
    await document.fonts.ready;
    const { left, right } = el.getBoundingClientRect();
    return {
      overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      horizontal: el.scrollWidth - el.clientWidth,
      vertical: el.scrollHeight - el.clientHeight,
      left,
      right,
      viewport: window.innerWidth,
    };
  });
  expect(geometry.overflow).toBe(0);
  expect(geometry.horizontal).toBeLessThanOrEqual(1);
  expect.soft(geometry.vertical, `vertical clipping on ${heading.page().url()}`).toBeLessThanOrEqual(1);
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport);
}

test('italic H1 screen headers fit 360px and 320px at 200% text scaling with zero horizontal overflow or H1 clipping', async ({ page }, testInfo) => {
  await setLocaleCookie(page.context(), 'ru');
  const h1 = page.locator('h1').first();
  for (const [route, size, weight, file] of [
    ['/', 22, 700, null],
    ['/nearby', 22, 700, 'h1-nearby-ru-320-200pct.png'],
    ['/favourites', 22, 700, null],
    ['/more', 22, 700, 'h1-more-ru-320-200pct.png'],
    ['/seller', 22, 700, 'h1-seller-ru-320-200pct.png'],
    ['/more/help', 17, 650, 'h1-help-ru-320-200pct.png'],
  ] as const) {
    await page.setViewportSize({ width: 360, height: 844 });
    await page.goto(route);
    await expectItalicHeading(h1, size, weight);
    await expectHeadingFits(h1);
    if (route === '/seller') await expectHeadingFits(page.locator('.h1'));

    await page.setViewportSize({ width: 320, height: 640 });
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await expectItalicHeading(h1, size * 2, weight);
    await expectHeadingFits(h1);
    if (route === '/seller') {
      const loginHeading = page.locator('.h1');
      await expectItalicHeading(loginHeading, 44, 700);
      await expectHeadingFits(loginHeading);
    }
    if (file && captureDir && testInfo.project.name === 'mobile') {
      await page.screenshot({ path: join(captureDir, file) });
    }
  }
});
