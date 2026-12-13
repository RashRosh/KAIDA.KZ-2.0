import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { buyerRatingFixture } from '../support/seller-rating-buyer-fixture';

const captureDir = process.env.SHARE_SCREENSHOT_DIR;
const test = base.extend<{ listing: {
  offer: string;
  point: string;
  seller: string;
  title: string;
  deactivate: () => Promise<void>;
} }>({
  listing: async ({}, provide) => {
    const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
    const fixture = buyerRatingFixture(pool);
    try {
      await fixture.create(new Date());
      const linked = (await pool.query<{ id: string; name: string }>(
        'SELECT id, name FROM products ORDER BY name LIMIT 1',
      )).rows[0]!;
      await pool.query(
        'UPDATE offers SET product_id = $1 WHERE id = $2',
        [linked.id, fixture.offerId],
      );
      await provide({
        offer: `/offers/${fixture.offerId}`,
        point: `/points/${fixture.pointId}`,
        seller: `/sellers/${fixture.sellerId}`,
        // B-CATNAME-LOCALE: a catalog-linked offer displays its localized catalog name to buyers.
        title: linked.name,
        deactivate: async () => {
          await pool.query("UPDATE offers SET status = 'inactive' WHERE id = $1", [fixture.offerId]);
        },
      });
    } finally {
      try {
        await fixture.remove();
      } finally {
        await pool.end();
      }
    }
  },
});

if (captureDir) test.use({ deviceScaleFactor: 2 });

async function mockShare(page: Page, mode: 'native' | 'abort' | 'clipboard' | 'manual') {
  const shares: ShareData[] = [];
  const copies: string[] = [];
  await page.exposeFunction('recordShare', (payload: ShareData) => { shares.push(payload); });
  await page.exposeFunction('recordCopy', (url: string) => { copies.push(url); });
  await page.addInitScript((mode) => {
    const { recordShare, recordCopy } = window as unknown as {
      recordShare: (payload: ShareData) => Promise<void>;
      recordCopy: (url: string) => Promise<void>;
    };
    Object.defineProperty(navigator, 'share', {
      value: mode === 'native' || mode === 'abort' ? async (payload: ShareData) => {
        await recordShare(payload);
        if (mode === 'abort') throw new DOMException('Cancelled', 'AbortError');
      } : undefined,
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (url: string) => {
        await recordCopy(url);
        if (mode === 'manual') throw new DOMException('Denied', 'NotAllowedError');
      } },
      configurable: true,
    });
  }, mode);
  return { shares, copies };
}

async function expectTouchTarget(target: Locator, size = 44) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(size);
  expect(box?.height).toBeGreaterThanOrEqual(size);
}

for (const mode of ['native', 'abort'] as const) {
  test(`B08 native share: ${mode} uses a canonical URL and a retail title`, async ({ page, baseURL, listing }) => {
    const { shares, copies } = await mockShare(page, mode);
    await page.goto(`${listing.offer}?return=/favourites#details`);
    await page.getByRole('button', { name: 'Поделиться', exact: true }).click();
    await expect.poll(() => shares).toEqual([{
      title: `${listing.title} · 1\u00a0250 ₸ /\u00a0кг`,
      url: baseURL + listing.offer,
    }]);
    await expect(page.getByTestId('share-copied-toast')).toHaveCount(0);
    await expect(page.getByTestId('share-manual-dialog')).toBeHidden();
    expect(copies).toEqual([]);
    await expect(page).toHaveURL(baseURL + listing.offer + '?return=/favourites#details');
  });
}

test('clipboard success keeps buyer actions and scroll in place, and the copied URL works for a guest', async ({ page, context, baseURL, listing }) => {
  const { copies } = await mockShare(page, 'clipboard');
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' && /\/api\/(favourites|interests|offers\/[^/]+\/visit-outcome)/.test(request.url())) {
      writes.push(request.url());
    }
  });
  await page.setViewportSize({ width: 360, height: 460 });
  await page.goto(`${listing.offer}?return=/favourites`);
  const heart = page.getByTestId('favourite-heart');
  const track = page.getByTestId('offer-track-button');
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await expect(track).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('visit-outcome-section')).toBeAttached();
  const main = page.locator('main');
  const scrollTop = await main.evaluate((element) => {
    element.scrollTop = 140;
    return element.scrollTop;
  });
  expect(scrollTop).toBeGreaterThan(0);

  await page.getByTestId('buyer-share-button').click();
  const toast = page.getByTestId('share-copied-toast');
  await expect(toast).toHaveAttribute('role', 'status');
  await expect(toast).toHaveText('Ссылка скопирована');
  expect(copies).toEqual([baseURL + listing.offer]);
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await expect(track).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('outcome-matched-done')).toHaveCount(0);
  expect(await main.evaluate((element) => element.scrollTop)).toBe(scrollTop);
  expect(writes).toEqual([]);
  await expect(toast).toBeHidden();

  const guest = await context.browser()!.newContext();
  try {
    const recipient = await guest.newPage();
    await recipient.goto(copies[0]);
    await expect(recipient.locator('#offer-title')).toHaveText(listing.title);
    await expect(recipient.getByTestId('buyer-share-button')).toBeVisible();
    await listing.deactivate();
    await recipient.reload();
    await expect(recipient.getByRole('heading', { name: 'Предложение недоступно' })).toBeVisible();
    await expect(recipient.getByRole('link', { name: 'Вернуться к выдаче' })).toHaveAttribute('href', '/');
    await expect(recipient.getByTestId('buyer-share-button')).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test('clipboard failure selects the readonly URL and each dismissal restores focus', async ({ page, baseURL, listing }) => {
  await mockShare(page, 'manual');
  await page.goto(`${listing.offer}?return=/favourites`);
  const share = page.getByTestId('buyer-share-button');
  const dialog = page.getByRole('dialog', { name: 'Поделиться ссылкой' });
  const input = dialog.getByRole('textbox', { name: 'Ссылка' });
  const url = baseURL + listing.offer;

  await share.click();
  await expect(dialog).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveJSProperty('readOnly', true);
  await expect(input).toHaveValue(url);
  await expect.poll(() => input.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd])).toEqual([0, url.length]);
  await page.keyboard.press('ArrowLeft');
  await expect(input).toHaveJSProperty('selectionEnd', 0);
  await input.click();
  await expect.poll(() => input.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd])).toEqual([0, url.length]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(share).toBeFocused();

  await share.click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(32, 32);
  await expect(dialog).toBeHidden();
  await expect(share).toBeFocused();

  await share.click();
  await dialog.getByRole('button', { name: 'Закрыть' }).click();
  await expect(dialog).toBeHidden();
  await expect(share).toBeFocused();
});

test('point and seller use their own canonical public URL and names', async ({ page, baseURL, listing }) => {
  const { shares } = await mockShare(page, 'native');
  for (const [index, [path, title]] of [[listing.point, 'Фруктовая лавка'], [listing.seller, 'Сад Алатау']].entries()) {
    await page.goto(`${path}?return=/favourites#details`);
    await page.getByRole('button', { name: 'Поделиться', exact: true }).click();
    await expect.poll(() => shares[index]).toEqual({ title, url: baseURL + path });
    await expect(page.locator('header')).toHaveCSS('height', '68px');
  }
});

test('preview and unavailable detail pages omit sharing', async ({ page, listing }) => {
  await page.goto(`${listing.offer}?preview=1&return=/seller`);
  await expect(page.locator('#offer-title')).toHaveText(listing.title);
  const share = page.getByTestId('buyer-share-button');
  await expect(share).toHaveCount(0);
  for (const route of ['offers', 'points', 'sellers']) {
    await page.goto(`/${route}/${randomUUID()}`);
    await expect(page.locator('main')).toBeVisible();
    await expect(share).toHaveCount(0);
  }
});

async function expectLayout(page: Page) {
  const metrics = await page.evaluate(() => {
    const { clientWidth, scrollWidth } = document.documentElement;
    const clipped = [...document.querySelectorAll('header, header h1, dialog[open], dialog[open] h2, dialog[open] p, [data-testid="share-copied-toast"]')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return element.scrollWidth > element.clientWidth + 1 || rect.left < 0 || rect.right > window.innerWidth;
      })
      .map((element) => element.textContent);
    return { overflow: Math.max(0, scrollWidth - clientWidth), fitsViewport: scrollWidth <= window.innerWidth, clipped };
  });
  expect(metrics).toEqual({ overflow: 0, fitsViewport: true, clipped: [] });
}

const translations = {
  ru: { button: 'Поделиться', copied: 'Ссылка скопирована', title: 'Поделиться ссылкой', hint: 'Скопируйте ссылку вручную', input: 'Ссылка', close: 'Закрыть' },
  kk: { button: 'Бөлісу', copied: 'Сілтеме көшірілді', title: 'Сілтемемен бөлісу', hint: 'Сілтемені қолмен көшіріңіз', input: 'Сілтеме', close: 'Жабу' },
};

for (const locale of ['ru', 'kk'] as const) {
  test(`${locale}: share controls fit 360px and 320px with 200% text`, async ({ page, context, baseURL, listing }, info) => {
    await context.addCookies([{ name: 'kaida_locale', value: locale, url: baseURL }]);
    await mockShare(page, 'clipboard');
    const copy = translations[locale];
    const directory = info.project.name === 'mobile' ? captureDir : undefined;
    if (directory) await mkdir(directory, { recursive: true });

    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const suffix = `${locale}-${width}${width === 320 ? '-200pct' : ''}`;
      async function open(path: string) {
        await page.goto(path);
        if (width === 320) {
          await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
          await expect(page.locator('html')).toHaveCSS('font-size', '32px');
        }
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expectTouchTarget(page.getByRole('button', { name: copy.button, exact: true }), 48);
        await expectLayout(page);
      }
      async function screenshot(name: string) {
        if (directory) await page.screenshot({ path: join(directory, `${name}-${suffix}.png`), animations: 'disabled', scale: 'device' });
      }

      await open(listing.offer);
      await screenshot('offer-header');
      const share = page.getByRole('button', { name: copy.button, exact: true });
      await share.click();
      await expect(page.getByTestId('share-copied-toast')).toHaveText(copy.copied);
      await expectLayout(page);
      await screenshot('offer-copied');

      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { value: undefined });
      });
      await share.click();
      const dialog = page.getByRole('dialog', { name: copy.title });
      await expect(dialog.getByText(copy.hint)).toBeVisible();
      await expectTouchTarget(dialog.getByRole('textbox', { name: copy.input }));
      await expectTouchTarget(dialog.getByRole('button', { name: copy.close }));
      await expectLayout(page);
      await screenshot('offer-manual');
      await page.keyboard.press('Escape');
      await expect(share).toBeFocused();

      await open(listing.point);
      await screenshot('point-header');
      await open(listing.seller);
    }
  });
}
