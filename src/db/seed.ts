import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { createDatabase, type Database } from './client';
import { productAliases, productLocalizedNames, products, sellers, locations, offers } from './schema';
import { WEEKDAYS, type OpeningHours } from '../modules/locations/hours/opening-hours';
import { sellerVerifiedPhones } from '../modules/sellers/db/seller-verified-phones.table';
import { syncWordFormGroups } from '../modules/search/word-forms/sync-word-form-groups';

export const seedIds = {
  lambProduct: '10000000-0000-4000-8000-000000000001',
  beefProduct: '10000000-0000-4000-8000-000000000002',
  lambAlias: '11000000-0000-4000-8000-000000000001',
  lambKazakhAlias: '11000000-0000-4000-8000-000000000002',
  seller: '20000000-0000-4000-8000-000000000001',
  location: '30000000-0000-4000-8000-000000000001',
  lambOffer: '40000000-0000-4000-8000-000000000001',
  beefOffer: '40000000-0000-4000-8000-000000000002',
} as const;

// Only these deterministic fictional records are upserted; no table is cleared.
export async function seedDatabase(db: Database, seedNow: Date = new Date()) {
  await db.transaction(async (tx) => {
    for (const product of [
      { id: seedIds.lambProduct, name: 'Баранина' },
      { id: seedIds.beefProduct, name: 'Говядина' },
    ]) {
      await tx.insert(products).values(product).onConflictDoUpdate({ target: products.id, set: product });
    }
    const lambAlias = { id: seedIds.lambAlias, productId: seedIds.lambProduct, name: 'мясо барана' };
    await tx.insert(productAliases).values(lambAlias).onConflictDoUpdate({ target: productAliases.id, set: lambAlias });
    const lambKazakhAlias = { id: seedIds.lambKazakhAlias, productId: seedIds.lambProduct, name: 'қой еті', locale: 'kk' };
    await tx.insert(productAliases).values(lambKazakhAlias).onConflictDoUpdate({ target: productAliases.id, set: lambKazakhAlias });

    for (const localizedName of [
      { productId: seedIds.lambProduct, locale: 'ru', name: 'Баранина' },
      { productId: seedIds.lambProduct, locale: 'kk', name: 'Қой еті, жауырын' },
      { productId: seedIds.beefProduct, locale: 'ru', name: 'Говядина' },
      { productId: seedIds.beefProduct, locale: 'kk', name: 'Сиыр еті' },
    ]) {
      await tx.insert(productLocalizedNames).values(localizedName).onConflictDoUpdate({
        target: [productLocalizedNames.productId, productLocalizedNames.locale],
        set: localizedName,
      });
    }

    const seller = {
      id: seedIds.seller,
      displayName: 'Асыл Ет, тестовый продавец',
      ownerUserId: null,
      contactPhoneE164: '+77000000001',
    };
    await tx.insert(sellers).values(seller).onConflictDoUpdate({ target: sellers.id, set: seller });
    const location = {
      id: seedIds.location,
      sellerId: seedIds.seller,
      name: 'Тестовая мясная точка',
      addressText: 'Алматы, Зелёный базар, тестовый павильон 12',
      type: 'pavilion',
      latitude: 43.2636,
      longitude: 76.9568,
      // point-contacts-hours: the demo point carries the verified phone and round-the-clock hours (deterministic state).
      phoneE164: '+77000000001',
      openingHours: {
        timeZone: 'Asia/Almaty' as const,
        days: Object.fromEntries(WEEKDAYS.map((day) => [day, { kind: '24h' as const }])) as OpeningHours['days'],
      },
      openingHoursNeedsReview: false,
    };
    await tx.insert(locations).values(location).onConflictDoUpdate({ target: locations.id, set: location });
    await tx.insert(sellerVerifiedPhones).values({ sellerId: seedIds.seller, phoneE164: '+77000000001', verifiedAt: new Date('2026-09-11T00:00:00Z') })
      .onConflictDoNothing();
    const timestamps = { createdAt: new Date('2026-09-11T00:00:00Z'), updatedAt: new Date('2026-09-11T00:00:00Z') };
    for (const offer of [
      { id: seedIds.lambOffer, productId: seedIds.lambProduct, title: 'Баранина', titleSearch: 'баранина', cardId: seedIds.lambOffer, priceAmount: '4200.00', priceCurrency: 'KZT', priceUnitCode: 'kg' as const, priceUnitValue: null, sellerComment: 'Свежий привоз.' },
      { id: seedIds.beefOffer, productId: seedIds.beefProduct, title: 'Говядина', titleSearch: 'говядина', cardId: seedIds.beefOffer, priceAmount: '3900.00', priceCurrency: 'KZT', priceUnitCode: null, priceUnitValue: null, sellerComment: 'Есть мякоть и мясо на кости.' },
    ]) {
      const row = {
        ...offer,
        sellerId: seedIds.seller,
        locationId: seedIds.location,
        status: 'active' as const,
        lastConfirmedAt: seedNow,
        ...timestamps,
      };
      await tx.insert(offers).values(row).onConflictDoUpdate({ target: offers.id, set: row });
    }
  });
  // perf-search-geo: the word-form lookup comes from word-forms.v1.csv at runtime; idempotent, so a repeat seed changes nothing.
  await syncWordFormGroups(db.$client);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, pool } = createDatabase(url);
  try {
    await seedDatabase(db);
    console.log('Catalog localization seed complete: 2 bilingual products, 2 aliases, 1 buyer-eligible seller/location, 2 fresh priced active offers.');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Mandatory Offer Price seed failed. Check PostgreSQL, DATABASE_URL and migrations.');
    process.exitCode = 1;
  });
}
