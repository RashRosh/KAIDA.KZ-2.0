import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';
import { voicePhone } from './voice-input-e2e';

// seller-voice-input (S18, P2-09): «Надиктовать товары» → recording → recognition (`fake`) → existing text input →
// existing «Черновики из текста» with the voice caption, the D-11 reminder and «Прослушать запись».

const REMINDER = 'Черновики составлены автоматически. Проверьте товары, цены, фасовку и наличие.';
const TRANSCRIPT = 'Картошка 250 за кг. Укроп 200 шт. Сыр 2900 за упаковку 400 г.';
const pointName = 'Точка голоса';
const screenshotDir = process.env.VOICE_INPUT_SCREENSHOT_DIR;

test.use({ deviceScaleFactor: 2, launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } });
test.skip(({ baseURL }) => !baseURL?.includes('3100'), 'voice input E2E runs on the default server with SELLER_VOICE_INPUT=fake');

// A microphone made of an oscillator: `tone` speaks, `silence` is quiet, `denied` refuses permission, `slow` grants
// a speaking microphone only after 1.5 s. Every stream handed out is kept in `__micStreams` to check it is released.
// `__slowErrorBody` makes the recognition answer 503 at once but deliver its JSON body 1.5 s later.
async function installMicrophone(page: Page) {
  await page.addInitScript(() => {
    const target = window as unknown as { __micMode: string; __micStreams: MediaStream[]; __slowErrorBody: boolean };
    target.__micMode = 'tone';
    target.__micStreams = [];
    target.__slowErrorBody = false;
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!target.__slowErrorBody || !url.includes('/api/seller/voice-input/transcriptions')) return originalFetch(input, init);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode(JSON.stringify({ error: { code: 'VOICE_INPUT_FAILED', message: 'x' } })));
            controller.close();
          }, 1_500);
        },
      });
      return new Response(body, { status: 503, headers: { 'content-type': 'application/json' } });
    };
    const devices = navigator.mediaDevices ?? {};
    Object.defineProperty(devices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        if (target.__micMode === 'denied') throw new DOMException('Permission denied', 'NotAllowedError');
        if (target.__micMode === 'slow') await new Promise((resolve) => setTimeout(resolve, 1_500));
        const context = new AudioContext();
        await context.resume();
        const oscillator = context.createOscillator();
        oscillator.frequency.value = 330;
        const gain = context.createGain();
        gain.gain.value = target.__micMode === 'silence' ? 0 : 0.6;
        const destination = context.createMediaStreamDestination();
        oscillator.connect(gain).connect(destination);
        oscillator.start();
        target.__micStreams.push(destination.stream);
        return destination.stream;
      },
    });
    if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: devices });
  });
}

async function setMicrophone(page: Page, mode: 'tone' | 'silence' | 'denied' | 'slow') {
  await page.evaluate((value) => { (window as unknown as { __micMode: string }).__micMode = value; }, mode);
}

async function withSeller(page: Page, phone: string, run: (pointId: string, pool: Pool) => Promise<void>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  const seller = 'SELECT id FROM sellers WHERE owner_user_id IN (SELECT id FROM users WHERE phone_e164=$1)';
  async function cleanup() {
    await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id=i.change_set_id WHERE cs.seller_id IN (${seller}))`, [phone]);
    await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${seller}))`, [phone]);
    await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM seller_text_submissions WHERE seller_id IN (${seller})`, [phone]);
    await pool.query(`DELETE FROM offer_drafts WHERE seller_id IN (${seller})`, [phone]);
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
      "INSERT INTO sellers (owner_user_id, display_name) SELECT id, 'Голосовая витрина' FROM users WHERE phone_e164=$1 RETURNING id",
      [phone],
    );
    const { rows: [point] } = await pool.query(
      "INSERT INTO locations (seller_id,name,address_text,type,latitude,longitude) VALUES ($1,$2,'Алматы, Зелёный базар','shop',43.25,76.95) RETURNING id",
      [owner.id, pointName],
    );
    await run(point.id, pool);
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
    const elements = [root, ...root.querySelectorAll('button, a, h1, h2, p, span, label, select')];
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

async function record(page: Page, seconds = 1.2) {
  await page.getByTestId('voice-start').click();
  await expect(page.getByTestId('voice-recording')).toBeVisible();
  await page.waitForTimeout(seconds * 1000);
}

test.describe('seller voice input', () => {
  test.beforeEach(async ({ page }) => {
    await installMicrophone(page);
  });

  test('a recording becomes drafts on the existing review without extra taps', async ({ page }, info) => {
    test.setTimeout(90_000);
    const mobile = info.project.name === 'mobile';
    if (mobile) await page.setViewportSize({ width: 360, height: 800 });
    await withSeller(page, voicePhone(info.project.name, 1), async (pointId) => {
      await page.goto('/seller');
      await page.getByRole('button', { name: 'Добавить или обновить товары', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Как добавить или обновить товары?', exact: true });
      await expect(sheet.getByTestId('source-manual-input')).toBeVisible();
      await expect(sheet.getByTestId('source-text-input')).toBeVisible();
      const voice = sheet.getByTestId('source-voice-input');
      await expect(voice).toContainText('Надиктовать товары');
      if (mobile) await capture(page, 'voice-hub-360.png');
      await voice.click();
      await expect(page).toHaveURL(/\/seller\/voice-input$/);

      const heading = page.getByRole('heading', { level: 1, name: 'Надиктовать товары' });
      await expect(heading).toBeVisible();
      expect(await heading.evaluate((element) => {
        const style = getComputedStyle(element);
        return { italic: style.fontStyle, bold: Number(style.fontWeight) >= 650 };
      })).toEqual({ italic: 'italic', bold: true });
      await expect(page.getByTestId('voice-target-name')).toContainText(pointName);
      await expect(page.getByTestId('voice-language-hint')).toHaveText('Пока распознаём только русскую речь.');
      const start = page.getByTestId('voice-start');
      await expect(start).toHaveText('Начать запись');
      expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(52);
      if (mobile) {
        await expectFits(page, page.getByTestId('voice-input'));
        await capture(page, 'voice-ready-360.png');
      }

      await record(page, 1.6);
      await expect(page.getByTestId('voice-timer')).toHaveText(/^0:0[1-9] \/ 1:00$/);
      await expect(page.getByTestId('voice-stop')).toHaveText('Остановить');
      if (mobile) {
        await expectFits(page, page.getByTestId('voice-input'));
        await capture(page, 'voice-recording-360.png');
      }
      await page.getByTestId('voice-stop').click();
      await expect(page.getByTestId('voice-progress')).toHaveText(/Распознаём запись…|Составляем черновики…/);

      await expect(page).toHaveURL(/\/seller\/text-input\/review\?input=[0-9a-f-]+&source=voice$/, { timeout: 20_000 });
      const source = page.getByTestId('voice-review-source');
      await expect(source).toContainText('Распознано из записи');
      await expect(page.getByTestId('voice-review-reminder')).toHaveText(REMINDER);
      await expect(page.getByTestId('text-review-raw')).toHaveText(TRANSCRIPT);
      await expect(page.getByTestId('text-review-point')).toContainText(pointName);
      const listen = page.getByTestId('voice-review-listen');
      await expect(listen).toHaveText('Прослушать запись');
      await expect(page.getByTestId(/^text-draft-/)).toHaveCount(3);
      await expect(page.getByTestId('text-proposal-submit')).toBeEnabled();
      if (mobile) {
        // The draft rows belong to the closed review screen; this slice checks its own strip and the page width.
        await expectFits(page, source);
        await capture(page, 'voice-review-360.png');
      }

      // D-3 = A: nothing of the recording is in browser storage; only the closed text-input review text is there.
      const stored = await page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)].join('\n'));
      expect(stored).not.toContain('RIFF');
      expect(stored.length).toBeLessThan(5_000);

      await listen.click();
      await expect(listen).toHaveAttribute('aria-pressed', /true|false/);

      // A reload keeps the caption and the reminder; the recording is gone from memory, so no playback button.
      await page.reload();
      await expect(page.getByTestId('voice-review-reminder')).toHaveText(REMINDER);
      await expect(page.getByTestId('voice-review-listen')).toHaveCount(0);
      expect(pointId).toBeTruthy();
    });
  });

  test('a denied microphone explains itself and offers the text list', async ({ page }, info) => {
    await withSeller(page, voicePhone(info.project.name, 2), async (pointId) => {
      await page.goto(`/seller/voice-input?point=${pointId}`);
      await expect(page.getByTestId('voice-target-name')).toContainText(pointName);
      await setMicrophone(page, 'denied');
      await page.getByTestId('voice-start').click();
      await expect(page.getByTestId('voice-error')).toContainText('Нет доступа к микрофону');
      await expect(page.getByRole('button', { name: 'Попробовать снова' })).toBeVisible();
      await expect(page.getByTestId('voice-write-list')).toHaveAttribute('href', `/seller/text-input?point=${pointId}`);
      await setMicrophone(page, 'tone');
      await page.getByRole('button', { name: 'Попробовать снова' }).click();
      await expect(page.getByTestId('voice-recording')).toBeVisible();
    });
  });

  test('silence is not sent and a failed recognition is retried with the same recording', async ({ page }, info) => {
    test.setTimeout(60_000);
    await withSeller(page, voicePhone(info.project.name, 3), async (pointId) => {
      let transcriptions = 0;
      await page.route('**/api/seller/voice-input/transcriptions', async (route) => {
        transcriptions += 1;
        if (transcriptions === 1) {
          await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VOICE_INPUT_FAILED', message: 'x' } }) });
        } else await route.continue();
      });
      await page.goto(`/seller/voice-input?point=${pointId}`);
      await setMicrophone(page, 'silence');
      await record(page);
      await page.getByTestId('voice-stop').click();
      await expect(page.getByTestId('voice-error')).toHaveAttribute('data-failure', 'noSpeech');
      expect(transcriptions).toBe(0);

      await setMicrophone(page, 'tone');
      await page.getByTestId('voice-start').click();
      await expect(page.getByTestId('voice-recording')).toBeVisible();
      await page.waitForTimeout(1_200);
      await page.getByTestId('voice-stop').click();
      await expect(page.getByTestId('voice-error')).toContainText('Не удалось распознать запись');
      await expect(page.getByRole('button', { name: 'Записать заново' })).toBeVisible();
      await page.getByTestId('voice-retry').click();
      await expect(page).toHaveURL(/\/seller\/text-input\/review\?input=.+&source=voice$/, { timeout: 20_000 });
      expect(transcriptions).toBe(2);
    });
  });

  test('a failed drafting step keeps the text: retry or open it as a text list', async ({ page }, info) => {
    test.setTimeout(60_000);
    await withSeller(page, voicePhone(info.project.name, 4), async (pointId) => {
      await page.route('**/api/seller/text-input', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEXT_INPUT_FAILED', message: 'x' } }) });
      });
      await page.goto(`/seller/voice-input?point=${pointId}`);
      await record(page);
      await page.getByTestId('voice-stop').click();
      await expect(page.getByTestId('voice-error')).toHaveText('Запись распознана, но черновики составить не удалось.');
      await expect(page.getByRole('button', { name: 'Повторить разбор' })).toBeVisible();
      await page.getByTestId('voice-open-as-text').click();
      await expect(page).toHaveURL(new RegExp(`/seller/text-input\\?point=${pointId}$`));
      await expect(page.getByLabel('Список товаров')).toHaveValue(TRANSCRIPT);
    });
  });

  test('a microphone granted after cancel or exit is released at once and nothing comes back', async ({ page }, info) => {
    test.setTimeout(60_000);
    const liveTracks = () => page.evaluate(() => (window as unknown as { __micStreams: MediaStream[] }).__micStreams
      .flatMap((stream) => stream.getTracks()).filter((track) => track.readyState === 'live').length);
    const handedOut = () => page.evaluate(() => (window as unknown as { __micStreams: MediaStream[] }).__micStreams.length);
    await withSeller(page, voicePhone(info.project.name, 7), async (pointId) => {
      await page.goto(`/seller/voice-input?point=${pointId}`);
      await setMicrophone(page, 'slow');
      await page.getByTestId('voice-start').click();
      await expect(page.getByText('Ждём доступ к микрофону…')).toBeVisible();
      await page.getByTestId('voice-cancel-request').click();
      await expect(page.getByTestId('voice-start')).toHaveText('Начать запись');
      await expect.poll(handedOut, { timeout: 5_000 }).toBe(1);
      await expect.poll(liveTracks).toBe(0);
      await expect(page.getByTestId('voice-recording')).toHaveCount(0);
      await expect(page.getByTestId('voice-start')).toBeEnabled();

      // Leaving the screen while the browser is still granting the microphone.
      await page.getByTestId('voice-start').click();
      await expect(page.getByText('Ждём доступ к микрофону…')).toBeVisible();
      await page.getByRole('button', { name: 'Назад' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить и выйти' }).click();
      await expect(page).toHaveURL(/\/seller$/);
      await expect.poll(handedOut, { timeout: 5_000 }).toBe(2);
      await expect.poll(liveTracks).toBe(0);
    });
  });

  test('a cancelled recognition stays cancelled when its late error body arrives', async ({ page }, info) => {
    test.setTimeout(60_000);
    await withSeller(page, voicePhone(info.project.name, 8), async (pointId) => {
      await page.goto(`/seller/voice-input?point=${pointId}`);
      await page.evaluate(() => { (window as unknown as { __slowErrorBody: boolean }).__slowErrorBody = true; });
      await record(page);
      await page.getByTestId('voice-stop').click();
      await expect(page.getByTestId('voice-progress')).toHaveText('Распознаём запись…');
      await page.getByRole('button', { name: 'Отмена' }).click();
      const error = page.getByTestId('voice-error');
      await expect(error).toHaveAttribute('data-failure', 'cancelled');
      await page.waitForTimeout(2_500);
      await expect(error).toHaveAttribute('data-failure', 'cancelled');
      await expect(page.getByTestId('voice-retry')).toBeVisible();
    });
  });

  test('leaving during a recording asks first', async ({ page }, info) => {
    await withSeller(page, voicePhone(info.project.name, 5), async (pointId) => {
      await page.goto(`/seller/voice-input?point=${pointId}`);
      await record(page, 0.6);
      await page.getByRole('button', { name: 'Назад' }).click();
      const dialog = page.getByRole('alertdialog', { name: 'Удалить запись и выйти?' });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Остаться' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('voice-recording')).toBeVisible();
      await page.getByRole('button', { name: 'Назад' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить и выйти' }).click();
      await expect(page).toHaveURL(/\/seller$/);
    });
  });

  test('ready screen fits 360 px in RU and KK and 320 px at 200 % text', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Mobile layout acceptance');
    await page.setViewportSize({ width: 360, height: 800 });
    await withSeller(page, voicePhone(info.project.name, 6), async (pointId) => {
      await page.goto(`/seller/voice-input?point=${pointId}`);
      const screen = page.getByTestId('voice-input');
      await expect(page.getByTestId('voice-target-name')).toBeVisible();
      await expectFits(page, screen);

      await page.setViewportSize({ width: 320, height: 800 });
      const enlarged = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await expectFits(page, screen);
      await capture(page, 'voice-ready-320-200pct.png');
      await enlarged.evaluate((node) => { node.parentNode?.removeChild(node); });

      await page.setViewportSize({ width: 360, height: 800 });
      await page.context().addCookies([{ name: 'kaida_locale', value: 'kk', domain: '127.0.0.1', path: '/' }]);
      await page.goto(`/seller/voice-input?point=${pointId}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Тауарларды айтып жазу' })).toBeVisible();
      await expect(page.getByTestId('voice-start')).toHaveText('Жазуды бастау');
      await expectFits(page, screen);
      await record(page, 0.8);
      await expectFits(page, screen);
    });
  });

  test('without voice access the hub has no voice row and the screen does not exist', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'One project is enough for the off path');
    // A seller outside SELLER_VOICE_INPUT_ALLOWLIST: the server keeps voice off for them.
    await withSeller(page, '+77000583001', async () => {
      await page.goto('/seller');
      await page.getByRole('button', { name: 'Добавить или обновить товары', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Как добавить или обновить товары?', exact: true });
      await expect(sheet.getByTestId('source-text-input')).toBeVisible();
      await expect(sheet.getByTestId('source-voice-input')).toHaveCount(0);
      expect((await page.goto('/seller/voice-input'))?.status()).toBe(404);
      const response = await page.request.post('/api/seller/voice-input/transcriptions', { data: Buffer.from('RIFF'), headers: { 'content-type': 'audio/wav' } });
      expect(response.status()).toBe(503);
      expect((await response.json()).error.code).toBe('VOICE_INPUT_UNAVAILABLE');
    });
  });
});
