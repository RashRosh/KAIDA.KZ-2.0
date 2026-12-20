import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { connectTestDatabase } from './database';
import { users } from '../../src/modules/identity/db/users.table';
import { sellers } from '../../src/modules/sellers/db/sellers.table';
import { sellerVerifiedPhones } from '../../src/modules/sellers/db/seller-verified-phones.table';
import { locations } from '../../src/modules/locations/db/locations.table';
import { offers } from '../../src/modules/offers/db/offers.table';
import { offerCardRemovals } from '../../src/modules/moderation/db/offer-card-removals.table';
import { getBuyerPointStorefront } from '../../src/modules/search/application/get-buyer-point-storefront';
import { sellerTelegramContacts } from '../../src/modules/sellers/db/seller-telegram-contacts.table';

describe('B-POINT-STOREFRONT — getBuyerPointStorefront integration', () => {
  let connection: Awaited<ReturnType<typeof connectTestDatabase>>;
  const createdUserIds: string[] = [];
  const createdSellerIds: string[] = [];
  const createdLocationIds: string[] = [];
  const createdOfferIds: string[] = [];
  const createdCardIds: string[] = [];

  beforeAll(async () => {
    connection = await connectTestDatabase();
  });

  afterAll(async () => {
    if (!connection) return;
    if (createdCardIds.length > 0) {
      await connection.db.delete(offerCardRemovals).where(inArray(offerCardRemovals.cardId, createdCardIds));
    }
    if (createdOfferIds.length > 0) {
      await connection.db.delete(offers).where(inArray(offers.id, createdOfferIds));
    }
    if (createdLocationIds.length > 0) {
      await connection.db.delete(locations).where(inArray(locations.id, createdLocationIds));
    }
    if (createdSellerIds.length > 0) {
      await connection.db.delete(sellerVerifiedPhones).where(inArray(sellerVerifiedPhones.sellerId, createdSellerIds));
      await connection.db.delete(sellers).where(inArray(sellers.id, createdSellerIds));
    }
    if (createdUserIds.length > 0) {
      await connection.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await connection.pool.end();
  });

  async function seedOffer(input: {
    sellerId: string;
    locationId: string;
    title: string;
    priceAmount: string;
    lastConfirmedAt: Date;
    status?: 'active' | 'inactive';
    removedByUserId?: string;
  }) {
    const id = randomUUID();
    const cardId = randomUUID();
    createdOfferIds.push(id);
    createdCardIds.push(cardId);
    await connection.db.insert(offers).values({
      id,
      cardId,
      sellerId: input.sellerId,
      locationId: input.locationId,
      title: input.title,
      titleSearch: input.title.toLowerCase(),
      priceAmount: input.priceAmount,
      priceCurrency: 'KZT',
      priceUnitCode: 'kg',
      status: input.status ?? 'active',
      lastConfirmedAt: input.lastConfirmedAt,
    });
    if (input.removedByUserId) {
      await connection.db.insert(offerCardRemovals).values({
        cardId,
        sellerId: input.sellerId,
        reason: 'other',
        removedByUserId: input.removedByUserId,
      });
    }
    return { id, cardId };
  }

  it('returns only buyer-visible offers of the exact location, ordered freshest first, without leaking other points, other sellers, unverified phones, or raw coordinates', async () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const sharedAddress = 'Алматы, Зелёный базар, ряд 3';

    const operatorUserId = randomUUID();
    createdUserIds.push(operatorUserId);
    await connection.db.insert(users).values({
      id: operatorUserId,
      phoneE164: `+7709${String(Math.floor(1000000 + Math.random() * 8999999))}`,
      createdAt: now,
    });

    const sellerAId = randomUUID();
    const sellerBId = randomUUID();
    createdSellerIds.push(sellerAId, sellerBId);
    await connection.db.insert(sellers).values([
      { id: sellerAId, displayName: 'Ферма Алатау', contactPhoneE164: '+77010000001' },
      { id: sellerBId, displayName: 'Соседний продавец', contactPhoneE164: '+77010000002' },
    ]);

    await connection.db.insert(sellerVerifiedPhones).values({
      sellerId: sellerAId,
      phoneE164: '+77011112233',
      verifiedAt: now,
    });
    // The 30-day freshness of the bot-linked username is measured against the real clock of the buyer read.
    const checkedAt = new Date();
    await connection.db.insert(sellerTelegramContacts).values({
      sellerId: sellerAId, telegramUserId: 7_700_451_001, telegramUsername: 'alatau_shop', linkedAt: checkedAt, usernameCheckedAt: checkedAt, updatedAt: checkedAt,
    });

    const locA1 = randomUUID();
    const locA2 = randomUUID();
    const locB1 = randomUUID();
    createdLocationIds.push(locA1, locA2, locB1);
    await connection.db.insert(locations).values([
      {
        id: locA1,
        sellerId: sellerAId,
        name: 'Лавка №12',
        addressText: sharedAddress,
        type: 'pavilion',
        latitude: 43.264,
        longitude: 76.957,
        phoneE164: '+77011112233', // verified
        whatsappPhoneE164: '+77019998877', // NOT verified -> must not appear
        telegramUsername: 'alatau_shop',
        // seller-tg-contact (D-1 = A): public only as the Seller's bot-linked Telegram
        telegramVerifiedAt: now,
      },
      {
        id: locA2,
        sellerId: sellerAId,
        name: 'Вторая точка Алатау',
        addressText: 'Алматы, ул. Абая 50',
        type: 'shop',
      },
      {
        id: locB1,
        sellerId: sellerBId,
        name: 'Лавка соседа',
        addressText: sharedAddress, // same physical address, different seller
        type: 'pavilion',
      },
    ]);

    const olderOffer = await seedOffer({
      sellerId: sellerAId,
      locationId: locA1,
      title: 'Яблоки Апорт',
      priceAmount: '850',
      lastConfirmedAt: new Date('2026-12-01T10:00:00Z'),
    });
    const newerOffer = await seedOffer({
      sellerId: sellerAId,
      locationId: locA1,
      title: 'Груши Дюшес',
      priceAmount: '1200',
      lastConfirmedAt: new Date('2026-12-02T11:30:00Z'),
    });
    // Must be excluded:
    await seedOffer({
      sellerId: sellerAId,
      locationId: locA1,
      title: 'Выключенный товар',
      priceAmount: '500',
      lastConfirmedAt: new Date('2026-12-02T11:50:00Z'),
      status: 'inactive',
    });
    await seedOffer({
      sellerId: sellerAId,
      locationId: locA1,
      title: 'Просроченный товар',
      priceAmount: '500',
      lastConfirmedAt: new Date('2026-10-01T10:00:00Z'),
    });
    await seedOffer({
      sellerId: sellerAId,
      locationId: locA1,
      title: 'Снятый оператором',
      priceAmount: '500',
      lastConfirmedAt: new Date('2026-12-02T11:55:00Z'),
      removedByUserId: operatorUserId,
    });
    await seedOffer({
      sellerId: sellerAId,
      locationId: locA2,
      title: 'Товар другой точки',
      priceAmount: '600',
      lastConfirmedAt: new Date('2026-12-02T11:59:00Z'),
    });
    await seedOffer({
      sellerId: sellerBId,
      locationId: locB1,
      title: 'Товар другого продавца по тому же адресу',
      priceAmount: '700',
      lastConfirmedAt: new Date('2026-12-02T11:59:00Z'),
    });

    const storefront = await getBuyerPointStorefront(locA1, {
      database: connection.db,
      clock: () => now,
      validityPeriodHours: 24 * 14,
      locale: 'ru',
    });

    expect(storefront).not.toBeNull();
    expect(storefront!.location.id).toBe(locA1);
    expect(storefront!.location.name).toBe('Лавка №12');
    expect(storefront!.location.addressText).toBe(sharedAddress);
    expect(storefront!.seller).toEqual({ id: sellerAId, displayName: 'Ферма Алатау' });
    expect(storefront!.routeAvailable).toBe(true);
    expect(storefront!.routeOfferId).toBe(newerOffer.id);

    // Verified contacts only: phone + telegram kept, unverified whatsapp stripped
    expect(storefront!.location.contacts?.phoneE164).toBe('+77011112233');
    expect(storefront!.location.contacts?.whatsappPhoneE164).toBeUndefined();
    expect(storefront!.location.contacts?.telegramUsername).toBe('alatau_shop');

    // Exact offers and freshest-first order
    expect(storefront!.offers.map((o) => o.id)).toEqual([newerOffer.id, olderOffer.id]);

    // Privacy: no raw coordinates or private seller fields serialized
    const serialized = JSON.stringify(storefront);
    expect(serialized).not.toContain('43.264');
    expect(serialized).not.toContain('76.957');
    expect(serialized).not.toContain('+77010000001');
    expect(serialized).not.toContain('+77019998877');
    expect(serialized).not.toContain('7700451001');
  });

  it('returns null for a point with zero buyer-visible offers and for a non-existent locationId', async () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const sellerId = randomUUID();
    const emptyLocId = randomUUID();
    createdSellerIds.push(sellerId);
    createdLocationIds.push(emptyLocId);

    await connection.db.insert(sellers).values({ id: sellerId, displayName: 'Скрытый продавец' });
    await connection.db.insert(locations).values({
      id: emptyLocId,
      sellerId,
      name: 'Пустая точка',
      addressText: 'Алматы, приватный адрес 1',
      type: 'shop',
    });
    await seedOffer({
      sellerId,
      locationId: emptyLocId,
      title: 'Старый товар',
      priceAmount: '400',
      lastConfirmedAt: new Date('2026-09-01T10:00:00Z'),
    });

    const emptyResult = await getBuyerPointStorefront(emptyLocId, {
      database: connection.db,
      clock: () => now,
      validityPeriodHours: 24 * 14,
      locale: 'ru',
    });
    expect(emptyResult).toBeNull();

    const missingResult = await getBuyerPointStorefront(randomUUID(), {
      database: connection.db,
      clock: () => now,
      validityPeriodHours: 24 * 14,
      locale: 'ru',
    });
    expect(missingResult).toBeNull();
  });
});
