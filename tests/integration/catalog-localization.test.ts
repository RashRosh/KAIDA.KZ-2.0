import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, beforeAll } from 'vitest';
import { seedDatabase, seedIds } from '../../src/db/seed';
import { resolveProduct } from '../../src/modules/catalog/application/resolve-product';
import { findNearbyOffers } from '../../src/modules/discovery/application/find-nearby-offers';
import { listFavourites, putFavourite } from '../../src/modules/favourites/application/manage-favourites';
import { listBuyerInterests, putBuyerInterest } from '../../src/modules/interests/application/manage-interests';
import { getBuyerOffer } from '../../src/modules/search/application/get-buyer-offer';
import { getBuyerPointStorefront } from '../../src/modules/search/application/get-buyer-point-storefront';
import { searchOffers } from '../../src/modules/search/application/search-offers';
import { buildCardPreview } from '../../src/modules/seller-input/application/card-preview';
import { connectTestDatabase } from './database';

describe.sequential('Catalog localization on PostgreSQL 18 (B-CATNAME-LOCALE)', () => {
  let connection: Awaited<ReturnType<typeof connectTestDatabase>>;
  const productIds: string[] = [];
  const offerIds: string[] = [];
  const userIds: string[] = [];
  const sellerIds: string[] = [];

  beforeAll(async () => {
    connection = await connectTestDatabase();
    await seedDatabase(connection.db);
  });
  afterAll(async () => {
    if (userIds.length > 0) {
      await connection.pool.query('DELETE FROM buyer_offer_favourites WHERE user_id = ANY($1::uuid[])', [userIds]);
      await connection.pool.query('DELETE FROM buyer_interests WHERE user_id = ANY($1::uuid[])', [userIds]);
    }
    if (offerIds.length > 0) {
      await connection.pool.query('DELETE FROM offers WHERE id = ANY($1::uuid[])', [offerIds]);
    }
    if (sellerIds.length > 0) {
      await connection.pool.query('DELETE FROM offers WHERE seller_id = ANY($1::uuid[])', [sellerIds]);
      await connection.pool.query('DELETE FROM locations WHERE seller_id = ANY($1::uuid[])', [sellerIds]);
      await connection.pool.query('DELETE FROM sellers WHERE id = ANY($1::uuid[])', [sellerIds]);
    }
    if (userIds.length > 0) {
      await connection.pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
    if (productIds.length > 0) {
      await connection.pool.query('DELETE FROM offers WHERE product_id = ANY($1::uuid[])', [productIds]);
      await connection.pool.query('DELETE FROM product_aliases WHERE product_id = ANY($1::uuid[])', [productIds]);
      await connection.pool.query('DELETE FROM product_localized_names WHERE product_id = ANY($1::uuid[])', [productIds]);
      await connection.pool.query('DELETE FROM products WHERE id = ANY($1::uuid[])', [productIds]);
    }
    await connection.pool.end();
  });

  it('resolves Russian and Kazakh catalog terms to one Product and displays localized catalog name on Search, Offer, Point Storefront and Nearby', async () => {
    const kkSeedAlias = (await connection.pool.query<{ name: string }>(
      'SELECT name FROM product_aliases WHERE id=$1',
      [seedIds.lambKazakhAlias],
    )).rows[0]?.name;
    const lambSeedName = (await connection.pool.query<{ name: string }>(
      'SELECT name FROM products WHERE id=$1',
      [seedIds.lambProduct],
    )).rows[0]?.name;
    const lambKkName = (await connection.pool.query<{ name: string }>(
      "SELECT name FROM product_localized_names WHERE product_id=$1 AND locale='kk'",
      [seedIds.lambProduct],
    )).rows[0]?.name;
    const lambSearchTerm = (await connection.pool.query<{ title_search: string }>(
      'SELECT title_search FROM offers WHERE id=$1',
      [seedIds.lambOffer],
    )).rows[0]?.title_search;
    expect(kkSeedAlias).toBeTruthy();
    expect(lambSeedName).toBeTruthy();
    expect(lambKkName).toMatch(/^Қой еті/u);
    expect(lambSearchTerm).toBeTruthy();

    await expect(resolveProduct(connection.db, kkSeedAlias)).resolves.toEqual({
      status: 'resolved',
      product: { id: seedIds.lambProduct, name: lambSeedName },
    });

    const ru = await searchOffers(lambSearchTerm, connection.db);
    const kk = await searchOffers(kkSeedAlias, connection.db, { locale: 'kk' });
    expect(kk.offers.map((offer) => offer.id)).toEqual(ru.offers.map((offer) => offer.id));
    expect(ru.offers[0]?.product).toEqual({ id: seedIds.lambProduct, name: lambSeedName });
    expect(kk.offers[0]?.product).toEqual({ id: seedIds.lambProduct, name: lambKkName });

    // Buyer Offer page
    const offerRu = await getBuyerOffer(seedIds.lambOffer, { database: connection.db, locale: 'ru' });
    const offerKk = await getBuyerOffer(seedIds.lambOffer, { database: connection.db, locale: 'kk' });
    expect(offerRu?.product).toEqual({ id: seedIds.lambProduct, name: lambSeedName });
    expect(offerKk?.product).toEqual({ id: seedIds.lambProduct, name: lambKkName });

    // Point Storefront
    const storefrontRu = await getBuyerPointStorefront(seedIds.location, { database: connection.db, locale: 'ru' });
    const storefrontKk = await getBuyerPointStorefront(seedIds.location, { database: connection.db, locale: 'kk' });
    expect(storefrontRu?.offers.find((o) => o.id === seedIds.lambOffer)?.product).toEqual({ id: seedIds.lambProduct, name: lambSeedName });
    expect(storefrontKk?.offers.find((o) => o.id === seedIds.lambOffer)?.product).toEqual({ id: seedIds.lambProduct, name: lambKkName });

    // Nearby
    const nearbyRu = await findNearbyOffers({ latitude: 43.2636, longitude: 76.9568 }, connection.db, { locale: 'ru' });
    const nearbyKk = await findNearbyOffers({ latitude: 43.2636, longitude: 76.9568 }, connection.db, { locale: 'kk' });
    expect(nearbyRu.offers.find((o) => o.id === seedIds.lambOffer)?.product).toEqual({ id: seedIds.lambProduct, name: lambSeedName });
    expect(nearbyKk.offers.find((o) => o.id === seedIds.lambOffer)?.product).toEqual({ id: seedIds.lambProduct, name: lambKkName });
  });

  it('preserves seller clarification in the seller language, switches to catalog name in the other locale, and keeps unlinked titles verbatim', async () => {
    const clarifiedRuOffer = randomUUID();
    const clarifiedKkOffer = randomUUID();
    const freeTitleOffer = randomUUID();
    offerIds.push(clarifiedRuOffer, clarifiedKkOffer, freeTitleOffer);

    await connection.pool.query(
      `INSERT INTO offers (id, product_id, seller_id, location_id, price_amount, price_currency, status, last_confirmed_at, title, title_search, card_id)
       VALUES
         ($1, $4, $5, $6, '5200', 'KZT', 'active', now(), 'Баранина, лопатка особая', 'баранина лопатка особая', gen_random_uuid()),
         ($2, $4, $5, $6, '5300', 'KZT', 'active', now(), 'Қой еті, жауырын, жас', 'қой еті жауырын жас', gen_random_uuid()),
         ($3, NULL, $5, $6, '900', 'KZT', 'active', now(), 'Домашний соус уникальный', 'домашний соус уникальный', gen_random_uuid())`,
      [clarifiedRuOffer, clarifiedKkOffer, freeTitleOffer, seedIds.lambProduct, seedIds.seller, seedIds.location],
    );

    const ruClarified = await getBuyerOffer(clarifiedRuOffer, { database: connection.db, locale: 'ru' });
    const kkClarified = await getBuyerOffer(clarifiedRuOffer, { database: connection.db, locale: 'kk' });
    expect(ruClarified?.product).toEqual({ id: seedIds.lambProduct, name: 'Баранина, лопатка особая' });
    expect(kkClarified?.product).toEqual({ id: seedIds.lambProduct, name: 'Қой еті, жауырын' });

    const kkSellerRuView = await getBuyerOffer(clarifiedKkOffer, { database: connection.db, locale: 'ru' });
    const kkSellerKkView = await getBuyerOffer(clarifiedKkOffer, { database: connection.db, locale: 'kk' });
    expect(kkSellerRuView?.product).toEqual({ id: seedIds.lambProduct, name: 'Баранина' });
    expect(kkSellerKkView?.product).toEqual({ id: seedIds.lambProduct, name: 'Қой еті, жауырын, жас' });

    const freeRu = await getBuyerOffer(freeTitleOffer, { database: connection.db, locale: 'ru' });
    const freeKk = await getBuyerOffer(freeTitleOffer, { database: connection.db, locale: 'kk' });
    expect(freeRu?.product).toEqual({ id: null, name: 'Домашний соус уникальный' });
    expect(freeKk?.product).toEqual({ id: null, name: 'Домашний соус уникальный' });
  });

  it('localizes available & unavailable Favourites, Tracked Interests, and Seller Pre-Publication Preview', async () => {
    const buyerId = randomUUID();
    const sellerUserId = randomUUID();
    const sellerId = randomUUID();
    const locationId = randomUUID();
    const inactiveOfferId = randomUUID();
    userIds.push(buyerId, sellerUserId);
    sellerIds.push(sellerId);
    offerIds.push(inactiveOfferId);

    await connection.pool.query(
      'INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, now()), ($3, $4, now())',
      [buyerId, '+77009991101', sellerUserId, '+77009991102'],
    );
    await connection.pool.query(
      'INSERT INTO sellers (id, display_name, owner_user_id, contact_phone_e164) VALUES ($1, $2, $3, $4)',
      [sellerId, 'CL Preview Seller', sellerUserId, '+77009991102'],
    );
    await connection.pool.query(
      `INSERT INTO locations (id, seller_id, name, address_text, type, latitude, longitude)
       VALUES ($1, $2, 'CL Point', 'Almaty, Test 1', 'shop', 43.26, 76.95)`,
      [locationId, sellerId],
    );
    await connection.pool.query(
      `INSERT INTO offers (id, product_id, seller_id, location_id, price_amount, price_currency, status, last_confirmed_at, title, title_search, card_id)
       VALUES ($1, $2, $3, $4, '4100', 'KZT', 'active', now(), 'Говядина', 'говядина', gen_random_uuid())`,
      [inactiveOfferId, seedIds.beefProduct, sellerId, locationId],
    );

    await putFavourite(buyerId, seedIds.lambOffer, seedIds.location, { database: connection.db });
    await putFavourite(buyerId, inactiveOfferId, locationId, { database: connection.db });
    await connection.pool.query("UPDATE offers SET status='inactive' WHERE id=$1", [inactiveOfferId]);

    const favsKk = await listFavourites(buyerId, { database: connection.db, locale: 'kk' });
    const avail = favsKk.find((f) => f.offerId === seedIds.lambOffer);
    const unavail = favsKk.find((f) => f.offerId === inactiveOfferId);
    expect(avail?.state === 'available' ? avail.offer.product : null).toEqual({ id: seedIds.lambProduct, name: 'Қой еті, жауырын' });
    expect(unavail?.state === 'unavailable' ? unavail.title : null).toBe('Сиыр еті');

    await putBuyerInterest(buyerId, seedIds.lambProduct, { database: connection.db });
    const interestsRu = await listBuyerInterests(buyerId, { database: connection.db, locale: 'ru' });
    const interestsKk = await listBuyerInterests(buyerId, { database: connection.db, locale: 'kk' });
    expect(interestsRu).toEqual([{ product: { id: seedIds.lambProduct, name: 'Баранина' } }]);
    expect(interestsKk).toEqual([{ product: { id: seedIds.lambProduct, name: 'Қой еті, жауырын' } }]);

    const previewKk = await buildCardPreview(sellerUserId, {
      kind: 'create',
      title: 'Баранина, лопатка',
      productId: seedIds.lambProduct,
      price: '5000',
      unit: { code: 'kg' },
      pack: null,
      sellerComment: null,
      photoIds: [],
      wholesale: null,
      points: [{ locationId }],
    }, { database: connection.db, locale: 'kk' });
    expect(previewKk[0]?.offer.product).toEqual({ id: seedIds.lambProduct, name: 'Қой еті, жауырын' });
  });

  it('finds an Offer through a Kazakh alias and falls back to Russian marked nameLocale=ru when Kazakh catalog name is missing', async () => {
    const productId = randomUUID();
    productIds.push(productId);
    await connection.pool.query('INSERT INTO products (id,name) VALUES ($1,$2)', [productId, 'Тестовый продукт без перевода']);
    await connection.pool.query('INSERT INTO product_aliases (product_id,name,locale) VALUES ($1,$2,$3)', [productId, 'аудармасыз өнім', 'kk']);
    await connection.pool.query(
      `INSERT INTO offers (product_id,seller_id,location_id,price_amount,price_currency,status,last_confirmed_at, title, title_search, card_id)
       VALUES ($1,$2,$3,'100','KZT','active',$4,(SELECT name FROM products WHERE id=$1::uuid),lower((SELECT name FROM products WHERE id=$1::uuid)),gen_random_uuid())`,
      [productId, seedIds.seller, seedIds.location, new Date()],
    );

    const resolution = await resolveProduct(connection.db, 'аудармасыз өнім');
    expect(resolution).toEqual({ status: 'resolved', product: { id: productId, name: 'Тестовый продукт без перевода' } });
    const result = await searchOffers('аудармасыз өнім', connection.db, { locale: 'kk' });
    expect(result.offers[0]?.product).toEqual({
      id: productId,
      name: 'Тестовый продукт без перевода',
      nameLocale: 'ru',
    });
  });

  it('allows duplicate normalized localized names and resolves them as ambiguous', async () => {
    const first = randomUUID();
    const second = randomUUID();
    productIds.push(first, second);
    await connection.pool.query('INSERT INTO products (id,name) VALUES ($1,$2),($3,$4)', [first, 'CL First', second, 'CL Second']);
    await connection.pool.query("INSERT INTO product_localized_names (product_id,locale,name) VALUES ($1,'kk',$2)", [first, 'Shared localized term']);
    await expect(connection.pool.query(
      "INSERT INTO product_localized_names (product_id,locale,name) VALUES ($1,'kk',$2)",
      [second, '  SHARED LOCALIZED TERM  '],
    )).resolves.toBeDefined();

    await expect(resolveProduct(connection.db, 'shared localized term')).resolves.toEqual({ status: 'ambiguous' });
  });

  it('keeps one localized canonical name per Product and locale', async () => {
    const productId = randomUUID();
    productIds.push(productId);
    await connection.pool.query('INSERT INTO products (id,name) VALUES ($1,$2)', [productId, 'CL Single Locale']);
    await connection.pool.query("INSERT INTO product_localized_names (product_id,locale,name) VALUES ($1,'kk',$2)", [productId, 'CL One']);

    await expect(connection.pool.query(
      "INSERT INTO product_localized_names (product_id,locale,name) VALUES ($1,'kk',$2)",
      [productId, 'CL Two'],
    )).rejects.toMatchObject({ code: '23505' });
  });

  it('continues resolving unique localized terms', async () => {
    const productId = randomUUID();
    productIds.push(productId);
    await connection.pool.query('INSERT INTO products (id,name) VALUES ($1,$2)', [productId, 'CL Unique']);
    await connection.pool.query("INSERT INTO product_localized_names (product_id,locale,name) VALUES ($1,'kk',$2)", [productId, 'CL Unique KK']);

    await expect(resolveProduct(connection.db, ' cl unique kk ')).resolves.toEqual({
      status: 'resolved',
      product: { id: productId, name: 'CL Unique' },
    });
  });
});
