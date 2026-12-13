import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../integration/database';

// operator-free-title-catalog §6/§8: a Seller publishes three free-title cards; the operator opens «Вне каталога»,
// links the first to an existing catalog Product, adds a new Russian-only Product for the second (after the duplicate
// refusal offers the existing one) and marks the third «Проверено, каталог не нужен». A non-operator gets 404; the
// buyer finds the second card by the new alias; 360 px and 320 px + 200% fit. Operator phones: playwright.config.ts.

// Acceptance screenshots go to SCREENSHOTS_DIR when set (the PO's review folder), otherwise to the test output.
const SHOTS = process.env.SCREENSHOTS_DIR;

function operatorPhone(projectName: string) {
  return projectName === 'mobile' ? '+77000994001' : '+77000994101';
}
function sellerPhone(projectName: string) {
  return projectName === 'mobile' ? '+77000994002' : '+77000994102';
}

async function withPool<T>(run: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

function catalogNames(word: string) {
  return { existing: `Изюм ${word}`, created: `Кишмиш ${word} новый`, alias: `сабза${word}`, category: `OPCAT_E2E_${word === 'кишмишмоб' ? 'MOB' : 'DESK'}` };
}

async function cleanup(phoneList: string[], word: string) {
  const names = catalogNames(word);
  await withPool(async (pool) => {
    for (const phone of phoneList) {
      const users = await pool.query('SELECT id FROM users WHERE phone_e164=$1', [phone]);
      for (const row of users.rows) {
        const bySeller = 'SELECT id FROM sellers WHERE owner_user_id=$1';
        await pool.query('DELETE FROM operator_catalog_audit WHERE operator_user_id=$1', [row.id]);
        await pool.query('DELETE FROM operator_catalog_dismissals WHERE operator_user_id=$1', [row.id]);
        await pool.query('DELETE FROM operator_feed_marks WHERE user_id=$1', [row.id]);
        await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${bySeller}))`, [row.id]);
        await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${bySeller})`, [row.id]);
        await pool.query(`DELETE FROM offers WHERE seller_id IN (${bySeller})`, [row.id]);
        await pool.query(`DELETE FROM locations WHERE seller_id IN (${bySeller})`, [row.id]);
        await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [row.id]);
        await pool.query('DELETE FROM auth_sessions WHERE user_id=$1', [row.id]);
      }
      await pool.query('DELETE FROM auth_otp_challenges WHERE phone_e164=$1', [phone]);
      await pool.query('DELETE FROM users WHERE phone_e164=$1', [phone]);
    }
    const products = 'SELECT id FROM products WHERE name = ANY($1::text[])';
    const productNames = [names.existing, names.created];
    await pool.query(`DELETE FROM operator_catalog_audit WHERE product_id IN (${products})`, [productNames]);
    await pool.query(`DELETE FROM product_aliases WHERE product_id IN (${products})`, [productNames]);
    await pool.query(`DELETE FROM product_localized_names WHERE product_id IN (${products})`, [productNames]);
    await pool.query(`DELETE FROM product_category_links WHERE product_id IN (${products})`, [productNames]);
    await pool.query('DELETE FROM products WHERE name = ANY($1::text[])', [productNames]);
    await pool.query('DELETE FROM product_categories WHERE code=$1', [names.category]);
  });
}

async function login(request: APIRequestContext, phone: string) {
  // Re-entering roles is a workflow prerequisite: make only this isolated phone's previous request eligible.
  await withPool((pool) => pool.query("UPDATE auth_otp_challenges SET created_at=created_at-interval '61 seconds' WHERE phone_e164=$1", [phone]));
  const requested = await (await request.post('/api/auth/otp/request', { data: { phone } })).json();
  expect((await request.post('/api/auth/otp/verify', { data: { challengeId: requested.challenge.id, code: requested.delivery.code } })).ok()).toBe(true);
}

async function prepareCatalog(word: string) {
  const names = catalogNames(word);
  await withPool(async (pool) => {
    await pool.query("INSERT INTO product_categories (code, label_ru, label_kk) VALUES ($1, 'Сухофрукты (проверка)', 'Кептірілген жемістер (тексеру)')", [names.category]);
    const product = await pool.query('INSERT INTO products (name) VALUES ($1) RETURNING id', [names.existing]);
    await pool.query("INSERT INTO product_localized_names (product_id, locale, name) VALUES ($1, 'ru', $2)", [product.rows[0].id, names.existing]);
    await pool.query('INSERT INTO product_category_links (product_id, category_code) VALUES ($1, $2)', [product.rows[0].id, names.category]);
  });
}

async function publishFreeCards(request: APIRequestContext, phone: string, titles: string[]) {
  await login(request, phone);
  const locationId = await withPool(async (pool) => {
    const user = await pool.query('SELECT id FROM users WHERE phone_e164=$1', [phone]);
    const seller = await pool.query('INSERT INTO sellers (owner_user_id, display_name) VALUES ($1,$2) RETURNING id', [user.rows[0].id, 'Сухофрукты']);
    const location = await pool.query("INSERT INTO locations (seller_id,name,address_text,type,latitude,longitude) VALUES ($1,'Алтын Орда','Алматы','shop',43.25,76.95) RETURNING id", [seller.rows[0].id]);
    return location.rows[0].id as string;
  });
  for (const title of titles) {
    const created = await request.post('/api/seller/cards/change-sets', {
      data: { productId: null, title, price: '2500', unit: { code: 'kg' }, pack: null, sellerComment: null, photoIds: [], points: [{ locationId }] },
    });
    expect(created.status()).toBe(201);
    const { changeSet } = await created.json();
    expect((await request.post(`/api/seller/change-sets/${changeSet.id}/confirm`)).ok()).toBe(true);
  }
}

async function cardIdOf(title: string) {
  return withPool(async (pool) => (await pool.query('SELECT card_id FROM offers WHERE title=$1 LIMIT 1', [title])).rows[0].card_id as string);
}

async function assertFits(page: Page) {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    const roots = [document.querySelector('header.bar'), document.querySelector('main'), document.querySelector('.foot')].filter(Boolean) as Element[];
    for (const root of roots) {
      for (const el of root.querySelectorAll('h1, h2, h3, p, button, a, label, span, input, select')) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > window.innerWidth + 1) problems.push(`right edge overflow on ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}"): ${rect.right}`);
        const style = getComputedStyle(el);
        const clips = style.overflowX === 'hidden' || style.overflow === 'hidden';
        if (clips && el.scrollWidth > el.clientWidth + 1) problems.push(`clipped ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}")`);
      }
      for (const el of root.querySelectorAll('button, a[href], input, select')) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.height < 44 - 0.5) problems.push(`small target ${el.tagName} ("${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"): ${rect.height}`);
      }
    }
    return problems;
  });
  expect(issues).toEqual([]);
}

async function capture(page: Page, info: { outputPath: (name: string) => string }, name: string, mobile: boolean) {
  if (!mobile) return;
  await page.evaluate(() => document.fonts.ready);
  // The phone frame scrolls inside itself: let it grow for a full-page shot, then restore it.
  const full = await page.addStyleTag({
    content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>main.body{overflow:visible!important;flex:none}',
  });
  await page.screenshot({ path: SHOTS ? `${SHOTS}/${name}.png` : info.outputPath(`${name}.png`), fullPage: true, animations: 'disabled' });
  await full.evaluate((node) => (node as Element).remove());
}

test.use({ deviceScaleFactor: 2 });

test('operator links, adds to the catalog and dismisses free-title cards from «Вне каталога»', async ({ page }, testInfo) => {
  const tag = testInfo.project.name;
  const mobile = tag === 'mobile';
  const operator = operatorPhone(tag);
  const seller = sellerPhone(tag);
  const word = mobile ? 'кишмишмоб' : 'кишмишдеск';
  const names = catalogNames(word);
  const titles = [`Сушёный виноград ${word} первый`, `Сушёный виноград ${word} второй`, `Набор ${word} ассорти`];
  try {
    await cleanup([operator, seller], word);
    await prepareCatalog(word);
    await publishFreeCards(page.request, seller, titles);
    const [firstCard, secondCard, thirdCard] = await Promise.all(titles.map(cardIdOf));

    // A non-operator: the new operator endpoints do not exist for them.
    expect((await page.request.get(`/api/operator/catalog/search?q=${encodeURIComponent('изюм')}`)).status()).toBe(404);
    expect((await page.request.get('/api/operator/catalog/categories')).status()).toBe(404);
    expect((await page.request.post('/api/operator/catalog/products', { data: { nameRu: 'Взлом', categoryCode: names.category } })).status()).toBe(404);
    expect((await page.request.post(`/api/operator/cards/${firstCard}/catalog-dismiss`)).status()).toBe(404);
    expect((await page.request.post(`/api/operator/cards/${firstCard}/catalog-link`, { data: { productId: firstCard } })).status()).toBe(404);

    await login(page.request, operator);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/operator');
    const chip = page.getByRole('button', { name: /^Вне каталога · \d+$/ });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    // Parallel E2E workers publish cards too: the count is checked as «at least ours», rows by presence.
    expect(Number((await chip.textContent())!.match(/(\d+)$/)![1])).toBeGreaterThanOrEqual(3);
    for (const title of titles) {
      await expect(page.getByRole('article').filter({ hasText: title })).toContainText('Вне каталога');
    }
    await assertFits(page);
    await capture(page, testInfo, 'operator-free-title-feed-360', mobile);

    // 320 px + 200% text: the «Вне каталога» queue with its badges still fits.
    await page.setViewportSize({ width: 320, height: 800 });
    const zoom = await page.addStyleTag({ content: 'html{font-size:32px!important}' });
    await assertFits(page);
    await capture(page, testInfo, 'operator-free-title-320-200pct', mobile);
    await zoom.evaluate((node) => (node as Element).remove());
    await page.setViewportSize({ width: 360, height: 800 });

    // 1 · link to the existing catalog Product through the catalog search.
    await page.getByRole('article').filter({ hasText: titles[0] }).getByRole('button', { name: titles[0] }).click();
    const catalog = page.getByTestId('operator-catalog');
    await expect(catalog).toContainText('Товар вне каталога · свободное название');
    await catalog.getByRole('button', { name: 'Привязать к каталогу' }).click();
    await catalog.getByRole('searchbox', { name: 'Найти товар в каталоге' }).fill(names.existing.toLowerCase());
    const pick = catalog.getByRole('button', { name: `Привязать к «${names.existing}»` });
    await expect(pick).toBeVisible();
    await assertFits(page);
    await capture(page, testInfo, 'operator-card-link-360', mobile);
    await pick.click();
    await expect(page.getByRole('status').filter({ hasText: 'Карточка привязана к каталогу' })).toBeVisible();
    await expect(catalog).toContainText(`Привязана к каталогу: ${names.existing}`);
    await expect(catalog.getByRole('button', { name: 'Отвязать от каталога' })).toBeVisible();
    await page.getByRole('button', { name: 'Назад' }).click();
    await expect(chip).toBeVisible();
    await expect(page.getByRole('article').filter({ hasText: titles[0] })).toHaveCount(0);

    // 2 · a new Product, Russian only; the duplicate Russian name first offers the existing Product.
    await page.getByRole('article').filter({ hasText: titles[1] }).getByRole('button', { name: titles[1] }).click();
    await catalog.getByRole('button', { name: 'Добавить новый товар в каталог' }).click();
    const form = catalog.getByRole('form', { name: 'Новый товар в каталоге' });
    await expect(form.getByRole('textbox', { name: /Название на русском/ })).toHaveValue(titles[1]);
    await form.getByRole('textbox', { name: /Название на русском/ }).fill(names.existing.toUpperCase());
    await form.getByRole('combobox', { name: /Категория/ }).selectOption(names.category);
    await form.getByRole('button', { name: 'Добавить в каталог и привязать' }).click();
    await expect(form.getByText(`Такой товар уже есть в каталоге: «${names.existing}».`)).toBeVisible();
    await expect(form.getByRole('button', { name: `Привязать к «${names.existing}»` })).toBeVisible();
    await form.getByRole('textbox', { name: /Название на русском/ }).fill(names.created);
    await expect(form.getByRole('textbox', { name: /Название на казахском/ })).toHaveValue('');
    await form.getByRole('textbox', { name: /Алиасы через запятую/ }).fill(`${names.alias}, ${names.alias.toUpperCase()}`);
    await assertFits(page);
    await capture(page, testInfo, 'operator-card-create-product-360', mobile);
    await form.getByRole('button', { name: 'Добавить в каталог и привязать' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Товар добавлен в каталог, карточка привязана' })).toBeVisible();
    await expect(catalog).toContainText(`Привязана к каталогу: ${names.created}`);
    await page.getByRole('button', { name: 'Назад' }).click();
    await expect(page.getByRole('article').filter({ hasText: titles[1] })).toHaveCount(0);

    // 3 · «Проверено, каталог не нужен».
    await page.getByRole('article').filter({ hasText: titles[2] }).getByRole('button', { name: titles[2] }).click();
    await catalog.getByRole('button', { name: 'Проверено, каталог не нужен' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Отмечено: каталог не нужен' })).toBeVisible();
    await expect(catalog).toContainText('Проверено, каталог не нужен');
    await expect(catalog.getByRole('button', { name: 'Вернуть в очередь «Вне каталога»' })).toBeVisible();
    await page.getByRole('button', { name: 'Назад' }).click();
    await expect(page.getByRole('article').filter({ hasText: titles[2] })).toHaveCount(0);
    await page.getByRole('button', { name: 'Все', exact: true }).click();
    await expect(page.getByRole('article').filter({ hasText: titles[2] }).first()).toContainText('Без каталога (проверено)');
    await expect(page.getByRole('article').filter({ hasText: titles[0] }).first()).not.toContainText('Вне каталога');

    // Data: only product_id changed; the new Product has no Kazakh name and one alias; the audit log has every step.
    await withPool(async (pool) => {
      const offers = (await pool.query(`SELECT o.card_id, o.title, o.price_amount::text AS price, p.name AS product
        FROM offers o LEFT JOIN products p ON p.id = o.product_id WHERE o.card_id = ANY($1::uuid[]) ORDER BY o.title`, [[firstCard, secondCard, thirdCard]])).rows;
      expect(Object.fromEntries(offers.map((row) => [row.card_id, row]))).toEqual({
        [firstCard]: { card_id: firstCard, title: titles[0], price: '2500', product: names.existing },
        [secondCard]: { card_id: secondCard, title: titles[1], price: '2500', product: names.created },
        [thirdCard]: { card_id: thirdCard, title: titles[2], price: '2500', product: null },
      });
      const created = (await pool.query('SELECT id, kb_product_id FROM products WHERE name=$1', [names.created])).rows[0];
      expect(created.kb_product_id).toBeNull();
      expect((await pool.query('SELECT locale FROM product_localized_names WHERE product_id=$1', [created.id])).rows).toEqual([{ locale: 'ru' }]);
      expect((await pool.query('SELECT name FROM product_aliases WHERE product_id=$1', [created.id])).rows).toEqual([{ name: names.alias }]);
      const actions = (await pool.query(`SELECT a.action FROM operator_catalog_audit a JOIN users u ON u.id = a.operator_user_id
        WHERE u.phone_e164=$1 ORDER BY a.created_at, a.action`, [operator])).rows.map((row) => row.action);
      expect(actions).toEqual(['link_card', 'create_product', 'link_card', 'dismiss_card']);
    });

    // Buyer: the new alias finds the second card and displays the new catalog product name (B-CATNAME-LOCALE).
    const search = await (await page.request.get(`/api/search?q=${encodeURIComponent(names.alias)}`)).json() as { offers: { product: { name: string } }[] };
    expect(search.offers.map((offer) => offer.product.name)).toContain(names.created);
  } finally {
    await cleanup([operator, seller], word);
  }
});
