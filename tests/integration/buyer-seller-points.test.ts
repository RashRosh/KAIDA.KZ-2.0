import { randomInt, randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { connectTestDatabase } from './database';
import { buyerRatingFixture } from '../support/seller-rating-buyer-fixture';
import { users } from '../../src/modules/identity/db/users.table';
import { locations } from '../../src/modules/locations/db/locations.table';
import { offerCardRemovals } from '../../src/modules/moderation/db/offer-card-removals.table';
import { offerDrafts } from '../../src/modules/offers/db/offer-drafts.table';
import { offers } from '../../src/modules/offers/db/offers.table';
import { sellers } from '../../src/modules/sellers/db/sellers.table';
import { getBuyerSellerPoints } from '../../src/modules/search/application/get-buyer-seller-points';

let connection: Awaited<ReturnType<typeof connectTestDatabase>>;

beforeAll(async () => { connection = await connectTestDatabase(); });
afterAll(async () => { await connection?.pool.end(); });

it('counts only buyer-visible offers of this seller and sorts the public points before applying the limit', async () => {
  const { db } = connection;
  const ownerUserId = randomUUID();
  const sellerId = randomUUID();
  const otherSellerId = randomUUID();
  const emptySellerId = randomUUID();
  const sellerIds = [sellerId, otherSellerId, emptySellerId];
  const now = new Date('2026-12-12T12:00:00Z');
  const recent = new Date('2026-12-12T11:00:00Z');
  const earlier = new Date('2026-12-12T10:00:00Z');
  const expired = new Date('2026-12-10T09:00:00Z');
  const options = { database: db, clock: () => now, validityPeriodHours: 24, locale: 'ru' as const, includeRating: false };

  function point(name: string, owner = sellerId) {
    return {
      id: randomUUID(), sellerId: owner, name, addressText: 'Общий адрес',
      type: 'shop' as const, latitude: 43.214567, longitude: 76.914567,
    };
  }

  function offer(locationId: string, lastConfirmedAt: Date, status: 'active' | 'inactive' = 'active', owner = sellerId) {
    return {
      locationId, lastConfirmedAt, status, sellerId: owner, cardId: randomUUID(),
      title: 'Помидоры', titleSearch: 'помидоры', priceAmount: '900', priceCurrency: 'KZT', priceUnitCode: 'kg' as const,
    };
  }

  const freshest = point('Ярмарка');
  const busy = point('Центр');
  const tied = [point('Алатау'), point('Алатау')].sort((a, b) => a.id.localeCompare(b.id));
  const lastName = point('Базар');
  const oldStock = point('Просроченные товары');
  const switchedOff = point('Выключенная точка');
  const removed = point('Снятая точка');
  const removedOffer = offer(removed.id, now);
  const draft = point('Черновая точка');
  const empty = point('Пустая точка', emptySellerId);
  const otherPoint = point('Чужая точка', otherSellerId);
  const privateSellerFields = {
    ownerUserId,
    contactPhoneE164: '+77012345678',
    whatsappPhoneE164: '+77018765432',
    telegramUsername: 'private_telegram_handle',
    instagramUsername: 'private_instagram_handle',
  };

  try {
    await db.insert(users).values({ id: ownerUserId, phoneE164: `+770${randomInt(10 ** 8).toString().padStart(8, '0')}`, createdAt: now });
    await db.insert(sellers).values([
      { id: sellerId, displayName: 'Алатау', ...privateSellerFields },
      { id: otherSellerId, displayName: 'Другой продавец' },
      { id: emptySellerId, displayName: 'Продавец без товаров' },
    ]);
    await db.insert(locations).values([freshest, busy, ...tied, lastName, oldStock, switchedOff, removed, draft, empty, otherPoint]);
    await db.insert(offers).values([
      offer(freshest.id, recent), offer(freshest.id, expired),
      offer(busy.id, earlier), offer(busy.id, earlier), offer(busy.id, now, 'inactive'),
      ...tied.map(({ id }) => offer(id, earlier)), offer(lastName.id, earlier),
      offer(oldStock.id, expired), offer(switchedOff.id, now, 'inactive'), removedOffer,
      offer(otherPoint.id, now, 'active', otherSellerId),
      offer(otherPoint.id, now), offer(draft.id, now, 'active', otherSellerId),
    ]);
    await db.insert(offerCardRemovals).values({
      cardId: removedOffer.cardId, sellerId, reason: 'prohibited_item', removedByUserId: ownerUserId,
    });
    await db.insert(offerDrafts).values({
      sellerId,
      payload: {
        title: 'Черновой товар', productId: null, price: '900', unit: { code: 'kg' }, pack: null,
        sellerComment: '', photoIds: [], points: [{ locationId: draft.id, ownPrice: null }],
      },
    });

    const result = await getBuyerSellerPoints(sellerId, options);
    expect(result?.seller).toEqual({ id: sellerId, displayName: 'Алатау' });
    expect(result?.points.map(({ id, activeOffersCount, latestConfirmedAt }) => [id, activeOffersCount, latestConfirmedAt])).toEqual([
      [freshest.id, 1, recent], [busy.id, 2, earlier], ...tied.map(({ id }) => [id, 1, earlier]), [lastName.id, 1, earlier],
    ]);
    const serialized = JSON.stringify(result);
    for (const privateValue of [...Object.values(privateSellerFields), freshest.latitude, freshest.longitude]) {
      expect(serialized).not.toContain(String(privateValue));
    }
    expect(await getBuyerSellerPoints(emptySellerId, options)).toBeNull();
    expect(await getBuyerSellerPoints(randomUUID(), options)).toBeNull();

    const additional = Array.from({ length: 100 }, (_, index) => point(`Точка ${String(index).padStart(3, '0')}`));
    await db.insert(locations).values(additional);
    await db.insert(offers).values(additional.map(({ id }) => offer(id, earlier)));
    const capped = await getBuyerSellerPoints(sellerId, options);
    expect(capped?.points.map(({ id }) => id)).toEqual([
      freshest.id, busy.id, ...tied.map(({ id }) => id), lastName.id, ...additional.slice(0, 95).map(({ id }) => id),
    ]);
  } finally {
    await db.delete(offerCardRemovals).where(inArray(offerCardRemovals.sellerId, sellerIds));
    await db.delete(offerDrafts).where(inArray(offerDrafts.sellerId, sellerIds));
    await db.delete(offers).where(inArray(offers.sellerId, sellerIds));
    await db.delete(locations).where(inArray(locations.sellerId, sellerIds));
    await db.delete(sellers).where(inArray(sellers.id, sellerIds));
    await db.delete(users).where(inArray(users.id, [ownerUserId]));
  }
});

it('returns the public seller and point with the buyer rating only when enabled', async () => {
  const fixture = buyerRatingFixture(connection.pool);
  const now = new Date();
  const options = { database: connection.db, clock: () => now };
  try {
    await fixture.create(now);
    for (let i = 0; i < 5; i++) await fixture.answer('matched', true);

    vi.stubEnv('BUYER_REPORTS_LOCAL_TESTING', '0');
    const result = await getBuyerSellerPoints(fixture.sellerId, options);
    expect(result).toEqual({
      seller: { id: fixture.sellerId, displayName: 'Сад Алатау' },
      points: [{
        id: fixture.pointId,
        name: 'Фруктовая лавка',
        addressText: 'Алматы, улица Абая, 50',
        openingHours: expect.objectContaining({ timeZone: 'Asia/Almaty' }),
        activeOffersCount: 1,
        latestConfirmedAt: now,
      }],
    });
    vi.stubEnv('BUYER_REPORTS_LOCAL_TESTING', '1');
    expect((await getBuyerSellerPoints(fixture.sellerId, options))?.sellerRating)
      .toEqual({ shown: true, sharePercent: 100, count: 5 });
    expect(await getBuyerSellerPoints(fixture.sellerId, { ...options, includeRating: false })).toEqual(result);
  } finally {
    vi.unstubAllEnvs();
    await fixture.remove();
  }
});
