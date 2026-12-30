import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import sharp from 'sharp';
import { testDatabaseUrl } from '../integration/database';
import { setLocaleCookie } from './buyer-helpers';
import { fillOfferFields, offerEditor } from './offer-editor-helpers';

// offer-photos §7: create with photos, cover by buttons, publish without photos through the reminder, a failed
// upload that blocks sending, edit removing photos, buyer cover → Offer page → gallery → back to the same list.

function phoneFor(projectName: string, slot: number) {
  return `+7700002${projectName === 'mobile' ? '98' : '99'}${slot}0`;
}

async function withPool<T>(run: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

async function cleanup(phone: string) {
  await withPool(async (pool) => {
    const users = await pool.query('SELECT id FROM users WHERE phone_e164=$1', [phone]);
    for (const row of users.rows) {
      const bySeller = 'SELECT id FROM sellers WHERE owner_user_id=$1';
      await pool.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id=i.change_set_id WHERE cs.seller_id IN (${bySeller}))`, [row.id]);
      await pool.query(`DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${bySeller}))`, [row.id]);
      await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${bySeller}))`, [row.id]);
      await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${bySeller})`, [row.id]);
      await pool.query(`DELETE FROM offers WHERE seller_id IN (${bySeller})`, [row.id]);
      await pool.query(`DELETE FROM locations WHERE seller_id IN (${bySeller})`, [row.id]);
      await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [row.id]);
      await pool.query('DELETE FROM photos WHERE owner_user_id=$1', [row.id]);
      await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [row.id]);
    }
    await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
    await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
  });
}

// A logged-in, buyer-visible Seller (public phone, point with geo) with exactly one point.
async function prepareSeller(page: Page, phone: string, label: string) {
  const requested = await (await page.request.post('/api/auth/otp/request', { data: { phone } })).json();
  expect((await page.request.post('/api/auth/otp/verify', { data: { challengeId: requested.challenge.id, code: requested.delivery.code } })).ok()).toBe(true);
  return withPool(async (pool) => {
    const user = await pool.query('SELECT id FROM users WHERE phone_e164=$1', [phone]);
    const seller = await pool.query('INSERT INTO sellers (owner_user_id, display_name, contact_phone_e164) VALUES ($1,$2,$3) RETURNING id', [user.rows[0].id, `Фото ${label}`, phone]);
    // The login phone on the point is verified without a code (point-contacts-hours).
    await pool.query("INSERT INTO locations (seller_id,name,address_text,type,latitude,longitude,phone_e164) VALUES ($1,$2,'Алматы, фото','shop',43.25,76.95,$3)", [seller.rows[0].id, `Фото точка ${label}`, phone]);
    return seller.rows[0].id as string;
  });
}

async function png(color: { r: number; g: number; b: number }, size = 640) {
  return sharp({ create: { width: size, height: Math.round(size * 0.75), channels: 3, background: color } }).png().toBuffer();
}

async function offerPhotoIds(sellerId: string) {
  return withPool(async (pool) => (await pool.query(
    'SELECT op.photo_id FROM offer_photos op JOIN offers o ON o.id=op.offer_id WHERE o.seller_id=$1 ORDER BY op.position',
    [sellerId],
  )).rows.map((row) => row.photo_id as string));
}

async function openCreate(page: Page) {
  await page.goto('/seller?new=1');
  const editor = offerEditor(page);
  await expect(editor).toBeVisible();
  return editor;
}

// seller-showcase-editor: the only point is chosen automatically; the editor goes straight to the review.
async function toConfirm(page: Page) {
  const editor = offerEditor(page);
  await editor.getByRole('button', { name: /^(Проверить карточку|Проверить и сохранить)$/ }).click();
  await expect(page).toHaveURL(/\/seller\/change-sets\/[0-9a-f-]+/);
}

test('Seller adds photos, makes the second the cover and publishes; Buyer opens the card page and returns to the list', async ({ page }, testInfo) => {
  const phone = phoneFor(testInfo.project.name, 1);
  await cleanup(phone);
  try {
    const sellerId = await prepareSeller(page, phone, `A ${testInfo.project.name}`);
    const editor = await openCreate(page);
    await expect(editor.getByText('0 из 5')).toBeVisible();
    await expect(editor.getByText('Карточки с фото выбирают чаще')).toHaveCount(0);

    await editor.locator('input[type="file"]').setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: await png({ r: 200, g: 40, b: 40 }) },
      { name: 'two.png', mimeType: 'image/png', buffer: await png({ r: 40, g: 160, b: 60 }) },
      { name: 'three.png', mimeType: 'image/png', buffer: await png({ r: 40, g: 60, b: 200 }) },
    ]);
    await expect(editor.getByText('3 из 5')).toBeVisible();
    await expect(editor.getByRole('progressbar')).toHaveCount(0);

    // Cover by the ☆ on the tile (seller-photo-tiles): photo 2 becomes the cover.
    await editor.getByRole('button', { name: 'Сделать обложкой: Фото 2' }).click();
    await expect(editor.getByRole('button', { name: 'Фото 1, обложка', exact: true })).toBeVisible();

    await fillOfferFields(page, { product: 'Баранина', price: '5100', unit: 'kg' });
    await toConfirm(page);
    await expect(page.locator('img[src*="/media/photos/"]').first()).toBeVisible();
    await expect(page.locator('.kv').filter({ has: page.getByText('Фото', { exact: true }) })).toHaveCount(0);
    await expect(page.getByText('Карточки с фото выбирают чаще')).toHaveCount(0);
    await page.getByRole('button', { name: /^(Подтвердить и опубликовать|Опубликовать)$/ }).click();
    await expect(page.getByRole('status').filter({ hasText: /Опубликовано|Предложение создано|Жарияланды/ })).toBeVisible();

    const photoIds = await offerPhotoIds(sellerId);
    expect(photoIds).toHaveLength(3);

    // Buyer: the result card shows the cover; tapping the name opens the Offer page with the gallery.
    await page.goto('/');
    await page.getByRole('searchbox').or(page.getByRole('textbox', { name: /Поиск/ })).first().fill('Баранина');
    await page.keyboard.press('Enter');
    const card = page.getByRole('article').filter({ hasText: `Фото точка A ${testInfo.project.name}` });
    await expect(card.locator(`img[src="/media/photos/${photoIds[0]}/thumb"]`)).toBeVisible();
    await expect(page).toHaveURL(/\?q=/);
    await card.getByRole('link', { name: 'Баранина' }).click();

    await expect(page).toHaveURL(/\/offers\/[0-9a-f-]+$/);
    const gallery = page.getByRole('region', { name: 'Фото товара' });
    await expect(gallery.getByText('1 из 3')).toBeVisible();
    await expect(gallery.getByRole('img', { name: 'Баранина, фото 1 из 3' })).toBeVisible();
    await gallery.getByRole('button', { name: 'Следующее фото' }).click();
    await expect(gallery.getByText('2 из 3')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Позвонить' }).or(page.getByRole('link', { name: /Позвонить/ })).first()).toBeVisible();

    await page.getByRole('link', { name: 'Назад' }).click();
    await expect(page).toHaveURL(/\/\?q=/);
    await expect(page.getByRole('article').filter({ hasText: `Фото точка A ${testInfo.project.name}` })).toBeVisible();

    // The photo is public now; a direct open of an unknown Offer page is neutral.
    expect((await page.request.get(`/media/photos/${photoIds[0]}/display`)).status()).toBe(200);
    await page.goto('/offers/00000000-0000-4000-8000-000000000000');
    await expect(page.getByRole('heading', { name: 'Предложение недоступно' })).toBeVisible();
  } finally {
    await cleanup(phone);
  }
});

test('a card without photos is published after the reminder; in Kazakh the reminder is translated', async ({ page }, testInfo) => {
  const phone = phoneFor(testInfo.project.name, 2);
  await cleanup(phone);
  try {
    const sellerId = await prepareSeller(page, phone, `B ${testInfo.project.name}`);
    await openCreate(page);
    await fillOfferFields(page, { product: 'Баранина', price: '4900', unit: 'kg' });
    await toConfirm(page);

    await expect(page.getByText('Карточки с фото выбирают чаще')).toBeVisible();
    await expect(page.locator('.kv').filter({ has: page.getByText('Фото', { exact: true }) })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Добавить фото' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Опубликовать без фото' })).toBeVisible();

    await setLocaleCookie(page.context(), 'kk');
    await page.reload();
    await expect(page.getByText('Фотосы бар карточкаларды жиі таңдайды')).toBeVisible();
    await page.getByRole('button', { name: 'Фотосыз жариялау' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Опубликовано|Предложение создано|Жарияланды/ })).toBeVisible();
    expect(await offerPhotoIds(sellerId)).toEqual([]);
  } finally {
    await cleanup(phone);
  }
});

test('a rejected file stays at its tile and blocks sending until it is removed; editing can remove every photo', async ({ page }, testInfo) => {
  const phone = phoneFor(testInfo.project.name, 3);
  await cleanup(phone);
  try {
    const sellerId = await prepareSeller(page, phone, `C ${testInfo.project.name}`);
    const editor = await openCreate(page);
    await editor.locator('input[type="file"]').setInputFiles([
      { name: 'good.png', mimeType: 'image/png', buffer: await png({ r: 120, g: 120, b: 40 }) },
      { name: 'tiny.png', mimeType: 'image/png', buffer: await png({ r: 10, g: 10, b: 10 }, 120) },
    ]);
    await expect(editor.getByText('Фото слишком маленькое')).toBeVisible();

    await fillOfferFields(page, { product: 'Баранина', price: '4800', unit: 'kg' });
    await editor.getByRole('button', { name: 'Проверить карточку' }).click();
    await expect(editor.getByText('Одно из фото не загрузилось — повторите или удалите его')).toBeVisible();
    await expect(page).not.toHaveURL(/change-sets/);

    await editor.getByText('Фото слишком маленькое').locator('..').getByRole('button', { name: 'Удалить' }).click();
    await expect(editor.getByText('1 из 5')).toBeVisible();
    await toConfirm(page);
    await page.getByRole('button', { name: /^(Подтвердить и опубликовать|Опубликовать)$/ }).click();
    await expect(page.getByRole('status').filter({ hasText: /Опубликовано|Предложение создано|Жарияланды/ })).toBeVisible();
    expect(await offerPhotoIds(sellerId)).toHaveLength(1);

    // Edit: remove the only photo; the review shows «Без фото» and the reminder.
    await page.getByRole('article').getByRole('button').first().click();
    await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
    const edit = offerEditor(page);
    await edit.getByRole('button', { name: 'Удалить: Фото 1, обложка' }).click();
    await expect(edit.getByText('0 из 5')).toBeVisible();
    await edit.getByRole('button', { name: 'Проверить и сохранить' }).click();
    await expect(page).toHaveURL(/\/seller\/change-sets\//);
    await expect(page.getByText('Карточки с фото выбирают чаще')).toBeVisible();
    await page.getByRole('button', { name: 'Опубликовать без фото' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Изменения опубликованы|Өзгерістер жарияланды/ })).toBeVisible();
    expect(await offerPhotoIds(sellerId)).toEqual([]);
  } finally {
    await cleanup(phone);
  }
});

test('photo tiles: arrows follow the photo, × deletes, drag stays under the pointer and reduced motion does not travel', async ({ page }, testInfo) => {
  const phone = phoneFor(testInfo.project.name, 4);
  await cleanup(phone);
  try {
    await prepareSeller(page, phone, `D ${testInfo.project.name}`);
    const editor = await openCreate(page);
    await editor.locator('input[type="file"]').setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: await png({ r: 200, g: 40, b: 40 }) },
      { name: 'two.png', mimeType: 'image/png', buffer: await png({ r: 40, g: 160, b: 60 }) },
      { name: 'three.png', mimeType: 'image/png', buffer: await png({ r: 40, g: 60, b: 200 }) },
    ]);
    await expect(editor.getByText('3 из 5')).toBeVisible();
    const srcs = () => editor.locator('li[data-photo-key] img').evaluateAll((images) => images.map((image) => (image as HTMLImageElement).src));
    const [one, two, three] = await srcs();

    // Tap: a ring on the tile and the toolbar under its row; the cover cannot move left.
    // The bottom of the tile: its top corners belong to ☆ and ×.
    await editor.getByRole('button', { name: 'Фото 1, обложка', exact: true }).click({ position: { x: 36, y: 60 } });
    const toolbar = editor.getByRole('toolbar', { name: 'Фото 1 из 3: порядок' });
    await expect(toolbar).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Переместить влево' })).toBeDisabled();

    // → twice: the photo travels to the end, the menu with it, and the right arrow goes dead at the edge.
    await toolbar.getByRole('button', { name: 'Переместить вправо' }).click();
    await editor.getByRole('toolbar', { name: 'Фото 2 из 3: порядок' }).getByRole('button', { name: 'Переместить вправо' }).click();
    const last = editor.getByRole('toolbar', { name: 'Фото 3 из 3: порядок' });
    await expect(last.getByRole('button', { name: 'Переместить вправо' })).toBeDisabled();
    expect(await srcs()).toEqual([two, three, one]);

    // Tapping outside closes the menu.
    await editor.getByText('Удерживайте фото, чтобы изменить порядок.').click();
    await expect(editor.getByRole('toolbar')).toHaveCount(0);

    // × deletes the tile.
    await editor.getByRole('button', { name: 'Удалить: Фото 3' }).click();
    await expect(editor.getByText('2 из 5')).toBeVisible();
    expect(await srcs()).toEqual([two, three]);

    // One pointer move into the neighbour's slot reorders without letting the lifted tile jump away from the pointer.
    const draggedLi = editor.locator('li[data-photo-key]').nth(1);
    const draggedKey = await draggedLi.getAttribute('data-photo-key');
    const tile = draggedLi.getByRole('button', { name: 'Фото 2', exact: true });
    const box = (await tile.boundingBox())!;
    const firstBox = (await editor.locator('li[data-photo-key]').first().boundingBox())!;
    const target = { x: firstBox.x + firstBox.width / 2, y: firstBox.y + 60 };
    await page.mouse.move(box.x + box.width / 2, box.y + 60);
    await page.mouse.down();
    await expect(editor.locator('.mt.lift')).toHaveCount(1);
    await page.mouse.move(target.x, target.y);
    await expect.poll(srcs).toEqual([three, two]);
    const movedBox = (await editor.locator(`li[data-photo-key="${draggedKey}"] .mt`).boundingBox())!;
    expect(target.x).toBeGreaterThanOrEqual(movedBox.x);
    expect(target.x).toBeLessThanOrEqual(movedBox.x + movedBox.width);
    expect(target.y).toBeGreaterThanOrEqual(movedBox.y);
    expect(target.y).toBeLessThanOrEqual(movedBox.y + movedBox.height);
    await page.mouse.up();
    await expect(editor.locator('.mt.lift')).toHaveCount(0);

    // The next press must target the settled tile, not its visual position during the 200 ms FLIP animation.
    await editor.locator('li[data-photo-key]').evaluateAll(async (items) => {
      const animations = items.flatMap((item) => item.getAnimations({ subtree: true }));
      await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
    });

    // Reduced motion still changes the order immediately, but the held tile neither scales nor travels.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reducedLi = editor.locator('li[data-photo-key]').nth(1);
    const reducedKey = await reducedLi.getAttribute('data-photo-key');
    const reducedTile = reducedLi.getByRole('button', { name: 'Фото 2', exact: true });
    const reducedBox = (await reducedTile.boundingBox())!;
    const reducedTargetBox = (await editor.locator('li[data-photo-key]').first().boundingBox())!;
    await page.mouse.move(reducedBox.x + reducedBox.width / 2, reducedBox.y + 60);
    await page.mouse.down();
    await expect(editor.locator('.mt.lift')).toHaveCount(1);
    await page.mouse.move(reducedTargetBox.x + reducedTargetBox.width / 2, reducedTargetBox.y + 60);
    await expect.poll(srcs).toEqual([two, three]);
    await expect(editor.locator(`li[data-photo-key="${reducedKey}"] .mt`)).toHaveCSS('transform', 'none');
    await page.mouse.up();
    await expect(editor.locator('.mt.lift')).toHaveCount(0);
  } finally {
    await cleanup(phone);
  }
});
