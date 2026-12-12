import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { setLocaleCookie } from './buyer-helpers';

const captureDir = process.env.H1_ITALIC_SCREENSHOT_DIR;

test.use({
  ...(captureDir ? { deviceScaleFactor: 2 } : {}),
});

async function expectBoldItalicH1(page: import('@playwright/test').Page, minWeight = 650) {
  const h1 = page.locator('h1').first();
  await expect(h1).toBeVisible();
  const style = await h1.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { fontStyle: cs.fontStyle, fontWeight: Number(cs.fontWeight) };
  });
  expect(style.fontStyle).toBe('italic');
  expect(style.fontWeight).toBeGreaterThanOrEqual(minWeight);
}

test('buyer H1 screen headers use bold/semibold italic while product titles and prices stay upright', async ({ page }, testInfo) => {
  await setLocaleCookie(page.context(), 'ru');
  if (captureDir) await page.setViewportSize({ width: 360, height: 844 });

  // 1. Search Home `/`
  await page.goto('/');
  await expectBoldItalicH1(page, 700);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-search-home-ru-360.png') });
  }

  // 2. Nearby `/nearby`
  await page.goto('/nearby');
  await expectBoldItalicH1(page, 700);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-nearby-ru-360.png') });
  }

  // 3. Favourites `/favourites`
  await page.goto('/favourites');
  await expectBoldItalicH1(page, 700);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-favourites-ru-360.png') });
  }

  // 4. More `/more` (L1 26px bold italic aligned with Nearby/Favourites) & Help `/more/help` (L2 17px semibold italic)
  await page.goto('/more');
  await expectBoldItalicH1(page, 700);
  const moreSize = await page.locator('h1').first().evaluate((el) => getComputedStyle(el).fontSize);
  expect(moreSize).toBe('26px');
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-more-ru-360.png') });
  }

  await page.goto('/more/help');
  await expectBoldItalicH1(page, 650);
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
  await expectBoldItalicH1(page, 650);
  const offerTitleStyle = await page.locator('#offer-title').evaluate((el) => getComputedStyle(el).fontStyle);
  expect(offerTitleStyle).toBe('normal');
  const offerPriceStyle = await page.getByTestId('offer-price').locator('b').first().evaluate((el) => getComputedStyle(el).fontStyle);
  expect(offerPriceStyle).toBe('normal');
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-offer-ru-360.png') });
  }

  // 6. Seller guest gate `/seller`: top bar H1 and `.h1` heading are bold italic, zero overflow.
  await page.goto('/seller');
  const sellerH1 = page.locator('.h1, h1').first();
  await expect(sellerH1).toBeVisible();
  const sellerStyle = await sellerH1.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { fontStyle: cs.fontStyle, fontWeight: Number(cs.fontWeight) };
  });
  expect(sellerStyle.fontStyle).toBe('italic');
  expect(sellerStyle.fontWeight).toBeGreaterThanOrEqual(650);
  if (captureDir && testInfo.project.name === 'mobile') {
    await page.screenshot({ path: join(captureDir, 'h1-seller-ru-360.png') });
  }
});

async function expectNoH1Clipping(page: import('@playwright/test').Page) {
  const h1 = page.locator('h1').first();
  const box = await h1.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1);
}

test('italic H1 screen headers fit 360px and 320px at 200% text scaling with zero horizontal overflow or H1 clipping', async ({ page }, testInfo) => {
  await setLocaleCookie(page.context(), 'ru');
  for (const [route, file] of [
    ['/nearby', 'h1-nearby-ru-320-200pct.png'],
    ['/more', null],
    ['/more/help', 'h1-help-ru-320-200pct.png'],
  ] as const) {
    await page.setViewportSize({ width: 360, height: 844 });
    await page.goto(route);
    await expectBoldItalicH1(page, 650);
    await expectNoH1Clipping(page);
    const overflow360 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow360).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 320, height: 640 });
    await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
    await expectBoldItalicH1(page, 650);
    await expectNoH1Clipping(page);
    const overflow320 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow320).toBeLessThanOrEqual(0);
    if (file && captureDir && testInfo.project.name === 'mobile') {
      await page.screenshot({ path: join(captureDir, file) });
    }
  }
});
