import { drizzle } from 'drizzle-orm/node-postgres';
import { expect, it, vi } from 'vitest';
import * as schema from '../../src/db/schema';
import { getBuyerOffer } from '../../src/modules/search/application/get-buyer-offer';
import { getBuyerPointStorefront } from '../../src/modules/search/application/get-buyer-point-storefront';
import { searchOffers } from '../../src/modules/search/application/search-offers';
import { buyerRatingFixture } from '../support/seller-rating-buyer-fixture';
import { connectTestDatabase } from './database';

it('reads the same three public rating fields on the offer and point, only when enabled', async () => {
  const { pool } = await connectTestDatabase();
  const fixture = buyerRatingFixture(pool);
  const queries: string[] = [];
  const database = drizzle({ client: pool, schema, logger: { logQuery: (query) => queries.push(query) } });
  const now = new Date();
  const options = { database, clock: () => now };
  const read = (includeRating?: boolean) => Promise.all([
    getBuyerOffer(fixture.offerId, { ...options, includeRating }),
    getBuyerPointStorefront(fixture.pointId, { ...options, includeRating }),
  ]);

  try {
    await fixture.create(now);
    await fixture.answer('matched', true);
    await fixture.answer('matched', false);
    await fixture.answer('matched', false);
    await fixture.answer('problem', true);

    for (const page of await read(true)) {
      expect(page?.sellerRating).toStrictEqual({ shown: false, sharePercent: null, count: 4 });
    }

    await fixture.answer('matched', true);
    await fixture.answer('problem', true, { exclude: true });
    vi.stubEnv('BUYER_REPORTS_LOCAL_TESTING', '1');
    // Four positive answers weigh 3 in total and one negative weighs 1.
    const expected = { shown: true, sharePercent: 75, count: 5 };
    for (const page of await read(true)) expect(page?.sellerRating).toStrictEqual(expected);
    for (const page of await read()) expect(page?.sellerRating).toStrictEqual(expected);

    queries.length = 0;
    for (const page of await read(false)) {
      expect(page).not.toBeNull();
      expect(page).not.toHaveProperty('sellerRating');
    }
    const result = await searchOffers(fixture.title, database, options);
    const offer = result.offers.find(({ id }) => id === fixture.offerId);
    expect(offer).toBeDefined();
    expect(offer).not.toHaveProperty('sellerRating');

    vi.stubEnv('BUYER_REPORTS_LOCAL_TESTING', '0');
    for (const page of await read()) {
      expect(page).not.toBeNull();
      expect(page).not.toHaveProperty('sellerRating');
    }
    expect(queries.some((query) => query.includes('visit_outcomes'))).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    try {
      await fixture.remove();
    } finally {
      await pool.end();
    }
  }
});
