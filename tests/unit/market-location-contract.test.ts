import { describe, expect, it } from 'vitest';
import { locationIdentitySchema } from '../../src/modules/locations/contracts/location.contract';
import { marketColumnsFor } from '../../src/modules/locations/market/market-location';

// B-MARKET-TEXT §3.3: every market field of a point is optional; KAIDA keeps the directory, the Seller only chooses.
const base = { name: 'Мясо у Айгуль', type: 'market', addressText: 'Алматы, ул. Жибек Жолы, 53' } as const;
const marketId = 'b0a10000-0000-4000-8000-000000000001';

describe('locationIdentitySchema market fields', () => {
  it('keeps an old body (no market fields) valid', () => {
    expect(locationIdentitySchema.parse(base)).toEqual(base);
  });

  it('accepts a directory market with pavilion, row, stall and landmark, trimmed', () => {
    expect(locationIdentitySchema.parse({
      ...base, marketId, marketPavilion: ' 2 ', marketRow: '4', marketStall: '15', marketLandmark: '  Вход с ул. Зенкова ',
    })).toEqual({ ...base, marketId, marketPavilion: '2', marketRow: '4', marketStall: '15', marketLandmark: 'Вход с ул. Зенкова' });
  });

  it('turns an empty text into null (the field is cleared)', () => {
    expect(locationIdentitySchema.parse({ ...base, marketRow: '   ', customMarketName: '', marketId: null }))
      .toEqual({ ...base, marketRow: null, customMarketName: null, marketId: null });
  });

  it('enforces the maximum lengths', () => {
    const ok = { customMarketName: 'а'.repeat(120), marketPavilion: 'а'.repeat(60), marketRow: 'а'.repeat(40), marketStall: 'а'.repeat(40), marketLandmark: 'а'.repeat(200) };
    expect(locationIdentitySchema.safeParse({ ...base, ...ok }).success).toBe(true);
    for (const [field, max] of [['customMarketName', 120], ['marketPavilion', 60], ['marketRow', 40], ['marketStall', 40], ['marketLandmark', 200]] as const) {
      expect(locationIdentitySchema.safeParse({ ...base, [field]: 'а'.repeat(max + 1) }).success, field).toBe(false);
    }
  });

  it('rejects a malformed market id and a directory market together with a custom name', () => {
    expect(locationIdentitySchema.safeParse({ ...base, marketId: 'zelenyy-bazar' }).success).toBe(false);
    expect(locationIdentitySchema.safeParse({ ...base, marketId, customMarketName: 'Другой' }).success).toBe(false);
    expect(locationIdentitySchema.safeParse({ ...base, marketId: null, customMarketName: 'Другой' }).success).toBe(true);
  });
});

describe('marketColumnsFor', () => {
  const input = { marketId, marketPavilion: '2', marketRow: '4', marketStall: '15', marketLandmark: 'Вход' };

  it('stores the fields for market and pavilion points (D-2 = A)', () => {
    const columns = { marketId, marketCustomName: null, marketPavilion: '2', marketRow: '4', marketStall: '15', marketLandmark: 'Вход' };
    expect(marketColumnsFor({ ...base, ...input })).toEqual(columns);
    expect(marketColumnsFor({ ...base, type: 'pavilion', ...input })).toEqual(columns);
  });

  it('clears every market field of a shop, home or other point', () => {
    const cleared = { marketId: null, marketCustomName: null, marketPavilion: null, marketRow: null, marketStall: null, marketLandmark: null };
    for (const type of ['shop', 'home', 'other'] as const) {
      expect(marketColumnsFor({ ...base, type, ...input })).toEqual(cleared);
    }
  });

  it('leaves an omitted field out, so an update keeps what was saved', () => {
    expect(marketColumnsFor({ ...base, marketRow: '5' })).toEqual({ marketRow: '5' });
    expect(marketColumnsFor(base)).toEqual({});
    // choosing a directory market drops a custom name, and the other way round
    expect(marketColumnsFor({ ...base, marketId })).toEqual({ marketId, marketCustomName: null });
    expect(marketColumnsFor({ ...base, customMarketName: 'Шыгыс' })).toEqual({ marketId: null, marketCustomName: 'Шыгыс' });
  });
});
