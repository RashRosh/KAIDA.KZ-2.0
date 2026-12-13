import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import {
  PHOTO_FAKE_NO_TEXT_MARKER,
  PHOTO_FAKE_TRANSCRIPT,
} from '../../src/modules/seller-photo-input/contracts/seller-photo-input.contract';
import { pngBytes } from '../support/photo-fixtures';
import { photoPhone } from './photo-input-e2e';

// seller-photo-input (S19, P2-10): «Сфотографировать прайс» → 1–3 photos → recognition (`fake`) → existing text input →
// existing «Черновики из текста» with the photo caption, the reminder and «Посмотреть фото».

const REMINDER = 'Черновики составлены автоматически. Проверьте товары, цены, фасовку и наличие.';
const pointName = 'Точка фото';
const screenshotDir = process.env.PHOTO_INPUT_SCREENSHOT_DIR;

type Upload = { name: string; mimeType: string; buffer: Buffer };

test.use({ deviceScaleFactor: 2 });
test.skip(({ baseURL }) => !baseURL?.includes('3100'), 'photo input E2E runs on the default server with SELLER_PHOTO_INPUT=fake');

// A photo of a paper price list drawn in the browser (a real, decodable image like a phone would give).
async function priceListPhoto(page: Page, name: string, type: 'image/png' | 'image/jpeg', lines: string[]): Promise<Upload> {
  const base64 = await page.evaluate(({ type: mime, lines: rows }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 640;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fbf7ef';
    context.fillRect(0, 0, 480, 640);
    context.strokeStyle = '#d9cfbf';
    for (let y = 120; y < 640; y += 64) { context.beginPath(); context.moveTo(24, y); context.lineTo(456, y); context.stroke(); }
    context.fillStyle = '#2a2230';
    context.font = 'bold 34px sans-serif';
    context.fillText('ПРАЙС', 32, 72);
    context.font = '28px sans-serif';
    rows.forEach((row, index) => context.fillText(row, 32, 166 + index * 64));
    return canvas.toDataURL(mime, 0.9).split(',')[1]!;
  }, { type, lines });
  return { name, mimeType: type, buffer: Buffer.from(base64, 'base64') };
}

async function twoPhotos(page: Page) {
  return [
    await priceListPhoto(page, 'prais-1.png', 'image/png', ['Помидоры — 900 ₸/кг', 'Қияр — 600 ₸/кг']),
    await priceListPhoto(page, 'prais-2.jpg', 'image/jpeg', ['Нан — 250 ₸/шт', 'Сүт 1 л — 450 ₸']),
  ];
}

async function withSeller(page: Page, phone: string, run: (pointId: string, pool: Pool, sellerId: string) => Promise<void>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const seller = 'SELECT id FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164=$1)';
  async function cleanup() {
    await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id=i.change_set_id WHERE cs.seller_id IN (${seller}))`, [phone]);
    await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${seller}))`, [phone]);
    await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM seller_text_submissions WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM offer_drafts WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${seller}))`, [phone]);
    await pool.query(`DELETE FROM offers WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM locations WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM sellers WHERE id IN (${seller})`, [phone]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE phone_e164=$1)', [phone]);
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
  }
  try {
    await cleanup();
    const requested = await page.request.post('/api/auth/otp/request', { data: { phone } });
    expect(requested.status()).toBe(201);
    const { challenge, delivery } = await requested.json() as { challenge: { id: string }; delivery: { code: string } };
    expect((await page.request.post('/api/auth/otp/verify', { data: { challengeId: challenge.id, code: delivery.code } })).ok()).toBe(true);
    const { rows: [owner] } = await pool.query(
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'Фото-витрина' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    const { rows: [point] } = await pool.query(
      "INSERT INTO locations (seller_id,name,address_text,type,latitude,longitude) VALUES ($1,$2,'Алматы, Зелёный базар','shop',43.25,76.95) RETURNING id",
      [owner.id, pointName],
    );
    await run(point.id, pool, owner.id);
  } finally {
    try {
      await cleanup();
    } finally {
      await pool.end();
    }
  }
}

async function capture(page: Page, name: string) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(screenshotDir, name), animations: 'disabled' });
}

async function expectFits(page: Page, surface: Locator) {
  await page.evaluate(() => document.fonts.ready);
  const layout = await surface.evaluate((root) => {
    const width = document.documentElement.clientWidth;
    const elements = [root, ...root.querySelectorAll('button, a, h1, h2, p, span, label, select, li')];
    return {
      documentFits: document.documentElement.scrollWidth <= width + 1,
      overflow: elements.filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (rect.right > width + 1 || element.scrollWidth > element.clientWidth + 1);
      }).map((element) => element.textContent?.trim()),
      smallTargets: [...root.querySelectorAll('button, a, select')].filter((element) => {
        const { width: w, height: h } = element.getBoundingClientRect();
        return w > 0 && (w < 43.9 || h < 43.9);
      }).map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim()),
    };
  });
  expect(layout).toEqual({ documentFits: true, overflow: [], smallTargets: [] });
}

const fileInput = (page: Page) => page.getByTestId('photo-file-input');

// Holds photo decoding in the browser until the test releases it, and records every object URL made and revoked.
async function holdDecoding(page: Page) {
  await page.addInitScript(() => {
    const state = { hold: false, waiting: [] as Array<() => void>, created: [] as string[], revoked: [] as string[] };
    Object.assign(window, { __photoTest: state });
    const decode = window.createImageBitmap.bind(window) as (source: ImageBitmapSource) => Promise<ImageBitmap>;
    window.createImageBitmap = (async (source: ImageBitmapSource) => {
      if (state.hold) await new Promise<void>((resolve) => state.waiting.push(resolve));
      return decode(source);
    }) as typeof window.createImageBitmap;
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => { const url = create(object); state.created.push(url); return url; };
    URL.revokeObjectURL = (url: string) => { state.revoked.push(url); revoke(url); };
  });
  type State = { hold: boolean; waiting: Array<() => void>; created: string[]; revoked: string[] };
  return {
    hold: () => page.evaluate(() => { (window as unknown as { __photoTest: State }).__photoTest.hold = true; }),
    waiting: () => page.evaluate(() => (window as unknown as { __photoTest: State }).__photoTest.waiting.length),
    release: () => page.evaluate(() => {
      const state = (window as unknown as { __photoTest: State }).__photoTest;
      state.hold = false;
      for (const resolve of state.waiting.splice(0)) resolve();
    }),
    leaked: () => page.evaluate(() => {
      const state = (window as unknown as { __photoTest: State }).__photoTest;
      return { created: state.created.length, alive: state.created.filter((url) => !state.revoked.includes(url)) };
    }),
  };
}


test.describe('seller photo input', () => {
  test('two photos become drafts on the existing review; the photos stay private', async ({ page }, info) => {
    test.setTimeout(120_000);
    const mobile = info.project.name === 'mobile';
    if (mobile) await page.setViewportSize({ width: 360, height: 800 });
    await withSeller(page, photoPhone(info.project.name, 1), async (_pointId, pool, sellerId) => {
      await page.goto('/seller');
      await page.getByRole('button', { name: 'Добавить или обновить товары', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Как добавить или обновить товары?', exact: true });
      await expect(sheet.getByTestId('source-text-input')).toBeVisible();
      const photo = sheet.getByTestId('source-photo-input');
      await expect(photo).toContainText('Сфотографировать прайс');
      if (mobile) await capture(page, 'photo-hub-360.png');
      await photo.click();
      await expect(page).toHaveURL(/\/seller\/photo-input$/);

      const heading = page.getByRole('heading', { level: 1, name: 'Сфотографировать прайс' });
      await expect(heading).toBeVisible();
      expect(await heading.evaluate((element) => {
        const style = getComputedStyle(element);
        return { italic: style.fontStyle, bold: Number(style.fontWeight) >= 650, size: style.fontSize };
      })).toEqual({ italic: 'italic', bold: true, size: '17px' });
      await expect(page.getByTestId('photo-target-name')).toContainText(pointName);
      await expect(page.getByTestId('photo-pick')).toHaveText('Сделать фото или выбрать');
      await expect(page.getByTestId('photo-privacy')).toHaveText('Исходные фото нужны только для распознавания — покупатели их не увидят.');
      await expect(fileInput(page)).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
      await expect(page.getByTestId('photo-submit')).toBeDisabled();
      if (mobile) {
        await expectFits(page, page.getByTestId('photo-input'));
        await capture(page, 'photo-ready-360.png');
      }

      await fileInput(page).setInputFiles(await twoPhotos(page));
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(2);
      // The thumbnails are redrawn JPEG copies behind blob: URLs of this page, never the picked files themselves.
      await expect.poll(() => page.getByTestId('photo-previews').getByRole('img').evaluateAll((items) => items.map((item) => {
        const image = item as HTMLImageElement;
        return image.src.startsWith(`blob:${location.origin}/`) && image.complete && image.naturalWidth > 0;
      }))).toEqual([true, true]);
      await expect(page.getByTestId('photo-count')).toHaveText('2 из 3');
      await expect(page.getByRole('button', { name: 'Удалить фото 2' })).toBeVisible();
      const submit = page.getByTestId('photo-submit');
      await expect(submit).toHaveText('Распознать и составить черновики');
      await expect(submit).toBeEnabled();
      expect((await submit.boundingBox())!.height).toBeGreaterThanOrEqual(52);
      if (mobile) {
        await expectFits(page, page.getByTestId('photo-input'));
        await capture(page, 'photo-selected-360.png');
      }

      await submit.click();
      await expect(page.getByTestId('photo-progress')).toHaveText(/Считываем текст с фото…|Составляем черновики…/);
      await expect(page.getByTestId('photo-cancel')).toHaveText('Отмена');

      await expect(page).toHaveURL(/\/seller\/text-input\/review\?input=[0-9a-f-]+&source=photo$/, { timeout: 20_000 });
      const source = page.getByTestId('photo-review-source');
      await expect(source).toContainText('Распознано с фото');
      await expect(page.getByTestId('photo-review-reminder')).toHaveText(REMINDER);
      await expect(page.getByTestId('text-input-reminder')).toHaveCount(0);
      await expect(page.getByTestId('text-review-raw')).toHaveText(PHOTO_FAKE_TRANSCRIPT);
      await expect(page.getByTestId('text-review-point')).toContainText(pointName);
      const view = page.getByTestId('photo-review-view');
      await expect(view).toHaveText('Посмотреть фото · 2');
      await expect(page.getByTestId(/^text-draft-/)).toHaveCount(4);
      if (mobile) {
        // The draft rows belong to the closed review screen; this slice checks its own strip and the page width.
        await expectFits(page, source);
        await capture(page, 'photo-review-360.png');
      }

      // D-3 = A: nothing of the photos is in browser storage; only the closed text-input review text is there.
      const stored = await page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)].join('\n'));
      expect(stored).not.toMatch(/data:image|blob:|iVBOR|\/9j\//);
      expect(stored.length).toBeLessThan(5_000);

      await view.click();
      const viewer = page.getByRole('dialog', { name: 'Исходные фото' });
      await expect(viewer).toBeVisible();
      const images = page.getByTestId('photo-viewer').getByRole('img');
      await expect(images).toHaveCount(2);
      await expect(images.first()).toHaveAttribute('src', /^blob:/);
      expect(await images.evaluateAll((items) => items.map((item) => (item as HTMLImageElement).naturalWidth > 0))).toEqual([true, true]);
      const close = page.getByTestId('photo-viewer-close');
      expect(Math.round((await close.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
      await close.click();
      await expect(viewer).toHaveCount(0);
      await expect(view).toBeFocused();

      // A reload keeps the caption and the reminder; the photos are gone from memory, so no viewer button.
      await page.reload();
      await expect(page.getByTestId('photo-review-reminder')).toHaveText(REMINDER);
      await expect(page.getByTestId('photo-review-view')).toHaveCount(0);

      // The drafts go on through the unchanged unified confirmation; no buyer photo is attached anywhere.
      const action = page.getByTestId('text-proposal-submit');
      await expect(action).toBeEnabled();
      await action.click();
      await expect(page.getByRole('heading', { level: 1, name: 'Проверьте изменения' })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Изменений: 4')).toBeVisible();
      await page.getByRole('button', { name: 'Подтвердить и опубликовать', exact: true }).click();
      await expect.poll(async () => (await pool.query('SELECT count(*)::int AS n FROM offers WHERE seller_id=$1', [sellerId])).rows[0].n, { timeout: 15_000 })
        .toBe(4);
      expect((await pool.query('SELECT count(*)::int AS n FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id=$1)', [sellerId])).rows[0].n).toBe(0);
      expect((await pool.query('SELECT count(*)::int AS n FROM photos WHERE owner_user_id IN (SELECT owner_user_id FROM sellers WHERE id=$1)', [sellerId])).rows[0].n).toBe(0);
    });
  });

  test('a file that is not a photo and a fourth photo are refused on the screen', async ({ page }, info) => {
    await withSeller(page, photoPhone(info.project.name, 2), async (pointId) => {
      await page.goto(`/seller/photo-input?point=${pointId}`);
      await expect(page.getByTestId('photo-target-name')).toContainText(pointName);
      await fileInput(page).setInputFiles({ name: 'prais.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
      await expect(page.getByTestId('photo-file-note')).toHaveText('Этот файл не подходит. Выберите фото в формате JPEG, PNG или WebP.');
      await expect(page.getByTestId('photo-previews')).toHaveCount(0);
      await expect(page.getByTestId('photo-submit')).toBeDisabled();

      const [first, second] = await twoPhotos(page);
      await fileInput(page).setInputFiles([first!, second!, first!, second!]);
      await expect(page.getByTestId('photo-file-note')).toHaveAttribute('data-note', 'tooMany');
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(3);
      await expect(page.getByTestId('photo-count')).toHaveText('3 из 3');
      await expect(page.getByTestId('photo-pick')).toHaveCount(0);
      await page.getByRole('button', { name: 'Удалить фото 3' }).click();
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(2);
      await expect(page.getByTestId('photo-file-note')).toHaveCount(0);
      await expect(page.getByTestId('photo-pick')).toHaveText('Добавить ещё фото');
    });
  });

  test('a photo without text and a failed recognition keep the photos for one-tap retry', async ({ page }, info) => {
    test.setTimeout(60_000);
    await withSeller(page, photoPhone(info.project.name, 3), async (pointId) => {
      await page.goto(`/seller/photo-input?point=${pointId}`);
      // The `fake` adapter reads a photo carrying the test marker as a photo without text.
      await fileInput(page).setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(pngBytes({ width: 40, height: 30, text: PHOTO_FAKE_NO_TEXT_MARKER })) });
      await page.getByTestId('photo-submit').click();
      await expect(page.getByTestId('photo-error')).toHaveText('Текст на фото не распознан. Попробуйте более чёткий снимок.');
      await expect(page.getByTestId('photo-choose-other')).toHaveText('Выбрать другие фото');
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(1);
      await page.getByRole('button', { name: 'Удалить фото 1' }).click();

      let extractions = 0;
      await page.route('**/api/seller/photo-input/extractions', async (route) => {
        extractions += 1;
        if (extractions === 1) {
          await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'PHOTO_INPUT_FAILED', message: 'x' } }) });
        } else await route.continue();
      });
      await fileInput(page).setInputFiles(await twoPhotos(page));
      await page.getByTestId('photo-submit').click();
      await expect(page.getByTestId('photo-error')).toHaveText('Не удалось распознать фото. Повторите или напишите список текстом.');
      await expect(page.getByTestId('photo-write-list')).toHaveAttribute('href', `/seller/text-input?point=${pointId}`);
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(2);
      await page.getByTestId('photo-retry').click();
      await expect(page).toHaveURL(/\/seller\/text-input\/review\?input=.+&source=photo$/, { timeout: 20_000 });
      expect(extractions).toBe(2);
      await expect(page.getByTestId('photo-review-view')).toHaveText('Посмотреть фото · 2');
    });
  });

  test('a failed drafting step keeps the text: retry or open it as a text list', async ({ page }, info) => {
    test.setTimeout(60_000);
    await withSeller(page, photoPhone(info.project.name, 4), async (pointId) => {
      let extractions = 0;
      const drafts: Array<{ text: string; requestId: string; locationId: string }> = [];
      await page.route('**/api/seller/photo-input/extractions', async (route) => {
        extractions += 1;
        await route.continue();
      });
      await page.route('**/api/seller/text-input', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        drafts.push(route.request().postDataJSON() as { text: string; requestId: string; locationId: string });
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEXT_INPUT_FAILED', message: 'x' } }) });
      });
      await page.goto(`/seller/photo-input?point=${pointId}`);
      await fileInput(page).setInputFiles((await twoPhotos(page)).slice(0, 1));
      await page.getByTestId('photo-submit').click();
      await expect(page.getByTestId('photo-error')).toHaveText('Текст с фото распознан, но черновики составить не удалось.');
      await expect(page.getByTestId('photo-retry-parse')).toHaveText('Повторить разбор');

      // A file that cannot be used does not change the selection: the recognised text and the failure stay as they were.
      await fileInput(page).setInputFiles({ name: 'prais.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
      await expect(page.getByTestId('photo-file-note')).toHaveText('Этот файл не подходит. Выберите фото в формате JPEG, PNG или WebP.');
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(1);
      await expect(page.getByTestId('photo-error')).toHaveAttribute('data-failure', 'parseFailed');
      await expect(page.getByTestId('photo-retry-parse')).toBeEnabled();
      expect({ extractions, drafts: drafts.length }).toEqual({ extractions: 1, drafts: 1 });
      expect(drafts[0]).toMatchObject({ text: PHOTO_FAKE_TRANSCRIPT, locationId: pointId });

      // «Повторить разбор» drafts the same text again under the same request id, without recognising the photos again.
      await page.getByTestId('photo-retry-parse').click();
      await expect.poll(() => drafts.length).toBe(2);
      await expect(page.getByTestId('photo-error')).toHaveAttribute('data-failure', 'parseFailed');
      expect(drafts[1]).toEqual(drafts[0]);
      expect(extractions).toBe(1);

      await page.getByTestId('photo-open-as-text').click();
      await expect(page).toHaveURL(new RegExp(`/seller/text-input\\?point=${pointId}$`));
      await expect(page.getByLabel('Список товаров')).toHaveValue(PHOTO_FAKE_TRANSCRIPT);
    });
  });

  test('a cancelled recognition stays cancelled when its late error body arrives', async ({ page }, info) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (!url.includes('/api/seller/photo-input/extractions')) return originalFetch(input, init);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => {
              controller.enqueue(new TextEncoder().encode(JSON.stringify({ error: { code: 'PHOTO_INPUT_NO_TEXT', message: 'x' } })));
              controller.close();
            }, 1_500);
          },
        });
        return new Response(body, { status: 422, headers: { 'content-type': 'application/json' } });
      };
    });
    await withSeller(page, photoPhone(info.project.name, 5), async (pointId) => {
      await page.goto(`/seller/photo-input?point=${pointId}`);
      await fileInput(page).setInputFiles((await twoPhotos(page)).slice(0, 1));
      await page.getByTestId('photo-submit').click();
      await expect(page.getByTestId('photo-progress')).toHaveText('Считываем текст с фото…');
      await page.getByTestId('photo-cancel').click();
      const error = page.getByTestId('photo-error');
      await expect(error).toHaveAttribute('data-failure', 'cancelled');
      await page.waitForTimeout(2_500);
      await expect(error).toHaveAttribute('data-failure', 'cancelled');
      await expect(page.getByTestId('photo-retry')).toBeVisible();
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(1);
    });
  });

  test('leaving with selected photos asks first', async ({ page }, info) => {
    await withSeller(page, photoPhone(info.project.name, 6), async (pointId) => {
      await page.goto(`/seller/photo-input?point=${pointId}`);
      await fileInput(page).setInputFiles((await twoPhotos(page)).slice(0, 1));
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(1);
      await page.getByRole('button', { name: 'Назад' }).click();
      const dialog = page.getByRole('alertdialog', { name: 'Удалить выбранные фото и выйти?' });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Остаться' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(1);
      await page.getByRole('button', { name: 'Назад' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить и выйти' }).click();
      await expect(page).toHaveURL(/\/seller$/);
    });
  });

  test('adding photos after a failed drafting step drops the old text: no stale retry drafts the old selection', async ({ page }, info) => {
    test.setTimeout(60_000);
    const decoding = await holdDecoding(page);
    let extractions = 0;
    let drafts = 0;
    await page.route('**/api/seller/photo-input/extractions', async (route) => {
      extractions += 1;
      await route.continue();
    });
    await page.route('**/api/seller/text-input', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      drafts += 1;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEXT_INPUT_FAILED', message: 'x' } }) });
    });
    await withSeller(page, photoPhone(info.project.name, 8), async (pointId) => {
      await page.goto(`/seller/photo-input?point=${pointId}`);
      const [first, second] = await twoPhotos(page);
      await fileInput(page).setInputFiles([first!]);
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(1);
      await page.getByTestId('photo-submit').click();
      await expect(page.getByTestId('photo-error')).toHaveAttribute('data-failure', 'parseFailed');
      expect({ extractions, drafts }).toEqual({ extractions: 1, drafts: 1 });

      await decoding.hold();
      await fileInput(page).setInputFiles([second!]);
      await expect.poll(decoding.waiting).toBe(1);
      const retry = page.getByTestId('photo-retry-parse');
      await expect(retry).toBeDisabled();
      await expect(page.getByTestId('photo-open-as-text')).toBeDisabled();
      // Even a click that reaches the button does nothing while the new photo is being prepared.
      await retry.evaluate((button) => (button as HTMLButtonElement).click());
      await page.waitForTimeout(500);
      expect({ extractions, drafts }).toEqual({ extractions: 1, drafts: 1 });
      await expect(page).toHaveURL(/\/seller\/photo-input\?/);

      await decoding.release();
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(2);
      await expect(page.getByTestId('photo-error')).toHaveCount(0);
      await expect(page.getByTestId('photo-submit')).toBeEnabled();
      expect({ extractions, drafts }).toEqual({ extractions: 1, drafts: 1 });
      // The new selection is recognised again from its photos; the old text is never drafted again.
      await page.getByTestId('photo-submit').click();
      await expect(page.getByTestId('photo-error')).toHaveAttribute('data-failure', 'parseFailed');
      expect({ extractions, drafts }).toEqual({ extractions: 2, drafts: 2 });
    });
  });

  test('a confirmed leave while a photo is being prepared drops that preparation', async ({ page }, info) => {
    test.setTimeout(60_000);
    const decoding = await holdDecoding(page);
    await withSeller(page, photoPhone(info.project.name, 9), async (pointId) => {
      await page.goto(`/seller/photo-input?point=${pointId}`);
      const [first, second] = await twoPhotos(page);
      await fileInput(page).setInputFiles([first!]);
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(1);

      // The way out to /seller is held, so the photo screen is still mounted when the held photo finishes decoding.
      let letGo: () => void = () => {};
      const navigationHeld = new Promise<void>((resolve) => { letGo = resolve; });
      let navigationAsked = false;
      await page.route((url) => url.pathname === '/seller', async (route) => {
        navigationAsked = true;
        await navigationHeld;
        await route.continue().catch(() => {});
      });

      await decoding.hold();
      await fileInput(page).setInputFiles([second!]);
      await expect.poll(decoding.waiting).toBe(1);
      await page.getByRole('button', { name: 'Назад' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить и выйти' }).click();
      await expect.poll(() => navigationAsked).toBe(true);
      await expect(page).toHaveURL(/\/seller\/photo-input\?/);
      expect(await decoding.leaked()).toEqual({ created: 1, alive: [] });

      // Decoding ends on the still open screen: the left preparation never makes a preview of its photo.
      await decoding.release();
      await page.waitForTimeout(1_000);
      await expect(page).toHaveURL(/\/seller\/photo-input\?/);
      await expect(page.getByTestId('photo-previews')).toHaveCount(0);
      expect(await decoding.leaked()).toEqual({ created: 1, alive: [] });

      letGo();
      await expect(page).toHaveURL(/\/seller$/);
      expect(await decoding.leaked()).toEqual({ created: 1, alive: [] });
    });
  });

  test('the screen fits 360 px in RU and KK and 320 px at 200 % text', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Mobile layout acceptance');
    await page.setViewportSize({ width: 360, height: 800 });
    await withSeller(page, photoPhone(info.project.name, 7), async (pointId) => {
      await page.goto(`/seller/photo-input?point=${pointId}`);
      const screen = page.getByTestId('photo-input');
      await expect(page.getByTestId('photo-target-name')).toBeVisible();
      await expectFits(page, screen);

      await page.setViewportSize({ width: 320, height: 800 });
      const enlarged = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await expectFits(page, screen);
      await capture(page, 'photo-ready-320-200pct.png');
      await fileInput(page).setInputFiles(await twoPhotos(page));
      await expect(page.getByTestId('photo-previews').getByRole('img')).toHaveCount(2);
      await expectFits(page, screen);
      await enlarged.evaluate((node) => { node.parentNode?.removeChild(node); });

      await page.setViewportSize({ width: 360, height: 800 });
      await page.context().addCookies([{ name: 'kaida_locale', value: 'kk', domain: '127.0.0.1', path: '/' }]);
      await page.goto(`/seller/photo-input?point=${pointId}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Прайсты суретке түсіру' })).toBeVisible();
      await expect(page.getByTestId('photo-pick')).toHaveText('Суретке түсіру немесе таңдау');
      await expectFits(page, screen);
      await fileInput(page).setInputFiles(await twoPhotos(page));
      await expect(page.getByTestId('photo-submit')).toHaveText('Танып, жобаларды құрастыру');
      await expectFits(page, screen);
    });
  });

  test('without photo access the hub has no photo row and the screen does not exist', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'One project is enough for the off path');
    // A seller outside SELLER_PHOTO_INPUT_ALLOWLIST: the server keeps photo input off for them.
    await withSeller(page, '+77000593001', async () => {
      await page.goto('/seller');
      await page.getByRole('button', { name: 'Добавить или обновить товары', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Как добавить или обновить товары?', exact: true });
      await expect(sheet.getByTestId('source-text-input')).toBeVisible();
      await expect(sheet.getByTestId('source-photo-input')).toHaveCount(0);
      expect((await page.goto('/seller/photo-input'))?.status()).toBe(404);
      const response = await page.request.post('/api/seller/photo-input/extractions', {
        multipart: { photos: { name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(pngBytes()) } },
      });
      expect(response.status()).toBe(503);
      expect((await response.json()).error.code).toBe('PHOTO_INPUT_UNAVAILABLE');
    });
  });
});
