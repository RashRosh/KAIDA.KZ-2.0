import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import { createOwnedLocation } from '../../src/modules/locations/application/create-owned-location';
import {
  createCatalogProduct,
  dismissCardCatalog,
  linkCardToCatalog,
  listCatalogCategories,
  searchCatalogProducts,
  undismissCardCatalog,
  unlinkCardFromCatalog,
} from '../../src/modules/moderation/application/operator-catalog';
import { loadOperatorCard, loadOperatorFeed } from '../../src/modules/moderation/application/operator-post-check';
import { OperatorCardNotFoundError } from '../../src/modules/moderation/contracts/moderation.contract';
import {
  catalogProductCreateBodySchema,
  CatalogCategoryNotFoundError,
  CatalogProductNotFoundError,
  DuplicateCatalogProductError,
} from '../../src/modules/moderation/contracts/operator-catalog.contract';
import { listOwnedOffers } from '../../src/modules/offers/application/list-owned-offers';
import { searchOffers } from '../../src/modules/search/application/search-offers';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { connectTestDatabase } from './database';

// operator-free-title-catalog §6: the «Вне каталога» queue and count, link / unlink without touching the Seller's
// title, price or freshness, a new Product with and without a Kazakh name, the duplicate refusal, the dismissal mark,
// the audit log and buyer catalog search right after the link.

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];

const T0 = new Date();
const clock = () => T0;
const SELLER = { id: '75000000-0000-4000-8000-000000000001', phone: '+77010007501' };
const OPERATOR = { id: '75000000-0000-4000-8000-000000000002', phone: '+77010007502' };
const CATEGORY = 'OPCAT_TEST_FRUITS';
const EXISTING_PRODUCT = '75000000-0000-4000-8000-0000000000a1';
const read = { clock, validityPeriodHours: 168 };
const NAME_PREFIX = 'Опкат';

async function cleanup() {
  const sellers = `SELECT id FROM sellers WHERE owner_user_id='${SELLER.id}'`;
  const products = `SELECT id FROM products WHERE name LIKE '${NAME_PREFIX}%'`;
  await pool.query('DELETE FROM operator_catalog_audit WHERE operator_user_id=$1', [OPERATOR.id]);
  await pool.query('DELETE FROM operator_catalog_dismissals WHERE operator_user_id=$1', [OPERATOR.id]);
  await pool.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellers}))`);
  await pool.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM offers WHERE seller_id IN (${sellers})`);
  await pool.query(`DELETE FROM locations WHERE seller_id IN (${sellers})`);
  await pool.query('DELETE FROM sellers WHERE owner_user_id=$1', [SELLER.id]);
  await pool.query(`DELETE FROM product_aliases WHERE product_id IN (${products})`);
  await pool.query(`DELETE FROM product_localized_names WHERE product_id IN (${products})`);
  await pool.query(`DELETE FROM product_category_links WHERE product_id IN (${products})`);
  await pool.query(`DELETE FROM products WHERE id IN (${products})`);
  await pool.query('DELETE FROM product_categories WHERE code=$1', [CATEGORY]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [[SELLER.id, OPERATOR.id], [SELLER.phone, OPERATOR.phone]]);
}

async function prepare() {
  await cleanup();
  await pool.query('INSERT INTO users (id, phone_e164, created_at) VALUES ($1,$2,$3),($4,$5,$3)', [SELLER.id, SELLER.phone, T0, OPERATOR.id, OPERATOR.phone]);
  await pool.query("INSERT INTO product_categories (code, label_ru, label_kk) VALUES ($1, 'Опкат фрукты', 'Опкат жемістер')", [CATEGORY]);
  await pool.query('INSERT INTO products (id, name) VALUES ($1, $2)', [EXISTING_PRODUCT, `${NAME_PREFIX} абрикос`]);
  await pool.query("INSERT INTO product_localized_names (product_id, locale, name) VALUES ($1, 'ru', $2)", [EXISTING_PRODUCT, `${NAME_PREFIX} абрикос`]);
  await pool.query('INSERT INTO product_category_links (product_id, category_code) VALUES ($1, $2)', [EXISTING_PRODUCT, CATEGORY]);
  const seller = await setupSeller(SELLER.id, {
    seller: { displayName: 'Free-title seller' },
    location: { name: 'Опкат точка А', type: 'shop', addressText: 'Almaty A' },
  }, { database: db });
  const b = await createOwnedLocation(SELLER.id, { name: 'Опкат точка Б', type: 'shop', addressText: 'Almaty B' }, { database: db });
  const points = [seller.locations[0]!.id, b.id];
  await pool.query('UPDATE locations SET latitude=43.25, longitude=76.95 WHERE id = ANY($1::uuid[])', [points]);
  return points;
}

async function publishCard(title: string, points: string[]) {
  const proposal = await createCardChangeSet(SELLER.id, cardCreateBodySchema.parse({
    productId: null, unit: { code: 'kg' }, pack: null, sellerComment: null, photoIds: [],
    title, price: '3000', points: points.map((locationId) => ({ locationId })),
  }), { database: db });
  await confirmSellerChangeSet(SELLER.id, proposal.id, { database: db, clock });
  const offers = (await listOwnedOffers(SELLER.id, { database: db, clock })).filter((offer) => offer.product.name === title);
  return offers[0]!.cardId;
}

async function offerRows(cardId: string) {
  return (await pool.query(`SELECT id, product_id, title, title_search, price_amount::text, last_confirmed_at, revision, updated_at
    FROM offers WHERE card_id=$1 ORDER BY id`, [cardId])).rows as Array<Record<string, unknown>>;
}

const withoutProduct = (rows: Array<Record<string, unknown>>) => rows.map(({ product_id: _product, ...rest }) => { void _product; return rest; });

async function audit(cardId: string) {
  return (await pool.query('SELECT action, product_id FROM operator_catalog_audit WHERE card_id=$1 ORDER BY created_at, action', [cardId])).rows;
}

async function freeTitleIds() {
  return (await loadOperatorFeed(OPERATOR.id, { tab: 'free_title', offset: 0 }, { database: db })).rows.map((row) => row.cardId);
}

beforeAll(async () => {
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('«Вне каталога» queue', () => {
  it('lists each free-title card once, newest first, counts them and flags rows of every tab', async () => {
    const points = await prepare();
    const countBefore = (await loadOperatorFeed(OPERATOR.id, { tab: 'new', offset: 0 }, { database: db })).freeTitleCount;
    const first = await publishCard('Опкатный сухофрукт первый', points);
    const second = await publishCard('Опкатный сухофрукт второй', points);
    // An exact catalog name links silently on publish (seller-showcase-editor decision e): not a free title.
    const linked = await publishCard(`${NAME_PREFIX} абрикос`, points);

    const page = await loadOperatorFeed(OPERATOR.id, { tab: 'free_title', offset: 0 }, { database: db });
    const ours = page.rows.filter((row) => [first, second, linked].includes(row.cardId));
    expect(ours.map((row) => row.cardId)).toEqual([second, first]);
    expect(ours.every((row) => !row.inCatalog && !row.catalogDismissed && row.productId === null)).toBe(true);
    expect(page.freeTitleCount).toBe(countBefore + 2);

    const all = await loadOperatorFeed(OPERATOR.id, { tab: 'all', offset: 0 }, { database: db });
    expect(all.freeTitleCount).toBe(page.freeTitleCount);
    const linkedRow = all.rows.find((row) => row.cardId === linked)!;
    expect(linkedRow).toMatchObject({ inCatalog: true, productId: EXISTING_PRODUCT, productName: `${NAME_PREFIX} абрикос`, catalogDismissed: false });
  });
});

describe('link and unlink', () => {
  it('changes only product_id of every point, leaves the queue, writes the audit log and buyers find the card by the product', async () => {
    const points = await prepare();
    const cardId = await publishCard('Опкатный урюк рыночный', points);
    const before = await offerRows(cardId);
    expect(before).toHaveLength(2);
    expect(before.every((row) => row.product_id === null)).toBe(true);
    expect((await searchOffers(`${NAME_PREFIX} абрикос`, db, { ...read, productId: EXISTING_PRODUCT })).offers.filter((offer) => offer.product.name === 'Опкатный урюк рыночный')).toHaveLength(0);

    const card = await linkCardToCatalog(OPERATOR.id, cardId, EXISTING_PRODUCT, { database: db });
    expect(card).toMatchObject({ inCatalog: true, productId: EXISTING_PRODUCT, productName: `${NAME_PREFIX} абрикос`, title: 'Опкатный урюк рыночный' });
    const after = await offerRows(cardId);
    expect(after.every((row) => row.product_id === EXISTING_PRODUCT)).toBe(true);
    expect(withoutProduct(after)).toEqual(withoutProduct(before));
    expect(await freeTitleIds()).not.toContain(cardId);
    const found = (await searchOffers(`${NAME_PREFIX} абрикос`, db, { ...read, productId: EXISTING_PRODUCT })).offers
      .filter((offer) => before.some((row) => row.id === offer.id));
    expect(found).toHaveLength(2);
    // B-CATNAME-LOCALE: once linked to catalog, buyers see the catalog product name while Seller's title stays unchanged in DB.
    expect(found.every((offer) => offer.product.id === EXISTING_PRODUCT && offer.product.name === `${NAME_PREFIX} абрикос`)).toBe(true);

    // A repeated link is a no-op: one audit row.
    await linkCardToCatalog(OPERATOR.id, cardId, EXISTING_PRODUCT, { database: db });
    expect(await audit(cardId)).toEqual([{ action: 'link_card', product_id: EXISTING_PRODUCT }]);

    const unlinked = await unlinkCardFromCatalog(OPERATOR.id, cardId, { database: db });
    expect(unlinked).toMatchObject({ inCatalog: false, productId: null, productName: null });
    const reverted = await offerRows(cardId);
    expect(reverted.every((row) => row.product_id === null)).toBe(true);
    expect(withoutProduct(reverted)).toEqual(withoutProduct(before));
    expect(await freeTitleIds()).toContain(cardId);
    await unlinkCardFromCatalog(OPERATOR.id, cardId, { database: db });
    expect(await audit(cardId)).toEqual([
      { action: 'link_card', product_id: EXISTING_PRODUCT },
      { action: 'unlink_card', product_id: EXISTING_PRODUCT },
    ]);
  });

  it('refuses an unknown card or product', async () => {
    const points = await prepare();
    const cardId = await publishCard('Опкатный инжир', points);
    await expect(linkCardToCatalog(OPERATOR.id, '75000000-0000-4000-8000-0000000000ff', EXISTING_PRODUCT, { database: db }))
      .rejects.toBeInstanceOf(OperatorCardNotFoundError);
    await expect(linkCardToCatalog(OPERATOR.id, cardId, '75000000-0000-4000-8000-0000000000fe', { database: db }))
      .rejects.toBeInstanceOf(CatalogProductNotFoundError);
    expect(await audit(cardId)).toEqual([]);
  });
});

describe('new catalog Product', () => {
  it('creates a Russian-only Product, links the card in the same transaction and buyers find it by an alias', async () => {
    const points = await prepare();
    const cardId = await publishCard('Опкатная джида сушёная', points);
    const before = await offerRows(cardId);
    await dismissCardCatalog(OPERATOR.id, cardId, { database: db });

    const input = catalogProductCreateBodySchema.parse({
      nameRu: `${NAME_PREFIX} джида`, nameKk: '  ', categoryCode: CATEGORY,
      aliases: ['лох узколистный', 'Лох узколистный', `${NAME_PREFIX} джида`], linkCardId: cardId,
    });
    const result = await createCatalogProduct(OPERATOR.id, input, { database: db });
    expect(result.product).toMatchObject({ nameRu: `${NAME_PREFIX} джида`, nameKk: null, categoryCode: CATEGORY });
    expect(result.card).toMatchObject({ inCatalog: true, productId: result.product.id, catalogDismissed: false });

    const product = (await pool.query('SELECT name, kb_product_id FROM products WHERE id=$1', [result.product.id])).rows;
    expect(product).toEqual([{ name: `${NAME_PREFIX} джида`, kb_product_id: null }]);
    expect((await pool.query('SELECT locale, name, verified_at FROM product_localized_names WHERE product_id=$1 ORDER BY locale', [result.product.id])).rows)
      .toEqual([{ locale: 'ru', name: `${NAME_PREFIX} джида`, verified_at: null }]);
    expect((await pool.query('SELECT category_code FROM product_category_links WHERE product_id=$1', [result.product.id])).rows)
      .toEqual([{ category_code: CATEGORY }]);
    expect((await pool.query('SELECT name FROM product_aliases WHERE product_id=$1', [result.product.id])).rows).toEqual([{ name: 'лох узколистный' }]);

    const after = await offerRows(cardId);
    expect(after.every((row) => row.product_id === result.product.id)).toBe(true);
    expect(withoutProduct(after)).toEqual(withoutProduct(before));
    expect((await pool.query('SELECT count(*)::int AS n FROM operator_catalog_dismissals WHERE card_id=$1', [cardId])).rows[0].n).toBe(0);
    expect(await audit(cardId)).toEqual([
      { action: 'dismiss_card', product_id: null },
      { action: 'create_product', product_id: result.product.id },
      { action: 'link_card', product_id: result.product.id },
    ]);

    // Buyer: the alias resolves to the new Product and the card's two points are found under the new catalog name (B-CATNAME-LOCALE).
    const found = (await searchOffers('лох узколистный', db, read)).offers
      .filter((offer) => before.some((row) => row.id === offer.id));
    expect(found).toHaveLength(2);
    expect(found.every((offer) => offer.product.id === result.product.id && offer.product.name === `${NAME_PREFIX} джида`)).toBe(true);
    // The operator search sees the new Product at once.
    expect(await searchCatalogProducts('опкат дж', { database: db })).toEqual([{ id: result.product.id, name: `${NAME_PREFIX} джида` }]);
  });

  it('stores the Kazakh name when given and refuses a duplicate Russian name with the existing Product', async () => {
    await prepare();
    const withKk = await createCatalogProduct(OPERATOR.id, catalogProductCreateBodySchema.parse({
      nameRu: `${NAME_PREFIX} кешью`, nameKk: 'Опкат кешью жаңғағы', categoryCode: CATEGORY,
    }), { database: db });
    expect(withKk.card).toBeUndefined();
    expect((await pool.query('SELECT locale, name FROM product_localized_names WHERE product_id=$1 ORDER BY locale', [withKk.product.id])).rows)
      .toEqual([{ locale: 'kk', name: 'Опкат кешью жаңғағы' }, { locale: 'ru', name: `${NAME_PREFIX} кешью` }]);

    const duplicate = createCatalogProduct(OPERATOR.id, catalogProductCreateBodySchema.parse({
      nameRu: 'ОПКАТ АБРИКОС', categoryCode: CATEGORY,
    }), { database: db });
    await expect(duplicate).rejects.toBeInstanceOf(DuplicateCatalogProductError);
    await expect(duplicate).rejects.toMatchObject({ existingProduct: { id: EXISTING_PRODUCT, name: `${NAME_PREFIX} абрикос` } });

    await expect(createCatalogProduct(OPERATOR.id, catalogProductCreateBodySchema.parse({
      nameRu: `${NAME_PREFIX} миндаль`, categoryCode: 'OPCAT_NO_SUCH',
    }), { database: db })).rejects.toBeInstanceOf(CatalogCategoryNotFoundError);
    expect((await pool.query("SELECT count(*)::int AS n FROM products WHERE name=$1", [`${NAME_PREFIX} миндаль`])).rows[0].n).toBe(0);

    const categories = await listCatalogCategories({ database: db });
    expect(categories).toContainEqual({ code: CATEGORY, labelRu: 'Опкат фрукты', labelKk: 'Опкат жемістер' });
  });

  it('rolls the Product back when the card to link does not exist', async () => {
    await prepare();
    await expect(createCatalogProduct(OPERATOR.id, catalogProductCreateBodySchema.parse({
      nameRu: `${NAME_PREFIX} фисташка`, categoryCode: CATEGORY, linkCardId: '75000000-0000-4000-8000-0000000000fd',
    }), { database: db })).rejects.toBeInstanceOf(OperatorCardNotFoundError);
    expect((await pool.query('SELECT count(*)::int AS n FROM products WHERE name=$1', [`${NAME_PREFIX} фисташка`])).rows[0].n).toBe(0);
  });
});

describe('«Проверено, каталог не нужен»', () => {
  it('removes the card from the queue and returns it, once each in the audit log', async () => {
    const points = await prepare();
    const cardId = await publishCard('Опкатный набор сухофруктов', points);
    const countBefore = (await loadOperatorFeed(OPERATOR.id, { tab: 'all', offset: 0 }, { database: db })).freeTitleCount;

    const dismissed = await dismissCardCatalog(OPERATOR.id, cardId, { database: db });
    expect(dismissed).toMatchObject({ inCatalog: false, catalogDismissed: true });
    await dismissCardCatalog(OPERATOR.id, cardId, { database: db });
    expect(await freeTitleIds()).not.toContain(cardId);
    const all = await loadOperatorFeed(OPERATOR.id, { tab: 'all', offset: 0 }, { database: db });
    expect(all.freeTitleCount).toBe(countBefore - 1);
    expect(all.rows.find((row) => row.cardId === cardId)).toMatchObject({ catalogDismissed: true, inCatalog: false });

    const back = await undismissCardCatalog(OPERATOR.id, cardId, { database: db });
    expect(back.catalogDismissed).toBe(false);
    await undismissCardCatalog(OPERATOR.id, cardId, { database: db });
    expect(await freeTitleIds()).toContain(cardId);
    expect((await loadOperatorCard(cardId, { database: db })).catalogDismissed).toBe(false);
    expect(await audit(cardId)).toEqual([{ action: 'dismiss_card', product_id: null }, { action: 'undismiss_card', product_id: null }]);
  });
});
