import { describe, expect, it, vi } from 'vitest';
import { setupSaveSchema } from '../../src/modules/sellers/application/setup-seller';
import { locationSaveSchema } from '../../src/modules/locations/contracts/location.contract';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import { createLocationRetryGuard } from '../../src/modules/locations/application/location-retry';

const identity = { name: 'First', type: 'shop', addressText: 'Market' };
const details = { phone: null, whatsapp: null, openingHours: unsetOpeningHours() };
const geo = { latitude: 43, longitude: 76 };
const clientRequestId = '20000000-0000-4000-8000-000000000036';

describe('atomic location save', () => {
  it('accepts a complete save, explicit clearing, and legacy payloads, refusing malformed additions', () => {
    for (const extra of [{}, { geo: null }, { geo, details, clientRequestId }]) {
      const value = { ...identity, ...extra };
      expect(locationSaveSchema.parse(value)).toEqual(value);
    }
    for (const extra of [{ geo: { latitude: 43 } }, { geo: { ...geo, longitude: 190 } }, { clientRequestId: 'x' },
      { details: { ...details, openingHours: {} } }, { details: { ...details, verified: true } }, { details: null }]) {
      expect(locationSaveSchema.safeParse({ ...identity, ...extra }).success).toBe(false);
    }
  });

  it('allows setup retries at either level, rejecting conflicting keys and forged details', () => {
    const seller = { displayName: 'Owner' };
    const location = { ...identity, geo, details };
    expect(setupSaveSchema.parse({ seller, location, clientRequestId })).toEqual({ seller, location, clientRequestId });
    expect(setupSaveSchema.safeParse({ seller, location: { ...location, clientRequestId } }).success).toBe(true);
    expect(setupSaveSchema.safeParse({ seller, clientRequestId, location: {
      ...location, clientRequestId: '20000000-0000-4000-8000-000000000037',
    } }).success).toBe(false);
    expect(setupSaveSchema.safeParse({ seller, location: { ...location, details: { ...details, verified: true } } }).success).toBe(false);
  });

  it('shares pending saves per user, checks replays, retries deleted rows and failures, and bounds TTL and LRU', async () => {
    let now = 0;
    const guard = createLocationRetryGuard({ now: () => now, capacity: 2, ttlMs: 100 });
    const create = vi.fn(async () => 'saved');
    const check = vi.fn(async () => true);
    const save = (user: string) => guard(user, clientRequestId, create, check);
    await Promise.all([save('a'), save('a')]);
    expect(create).toHaveBeenCalledTimes(1);
    await save('b');
    await save('a');
    expect(check).toHaveBeenCalledWith('saved');
    await save('c');
    await save('b');
    expect(create).toHaveBeenCalledTimes(4);
    check.mockResolvedValueOnce(false);
    await Promise.all([save('b'), save('b')]);
    expect(create).toHaveBeenCalledTimes(5);
    now = 101;
    await save('b');
    expect(create).toHaveBeenCalledTimes(6);
    create.mockRejectedValueOnce(Error('rollback'));
    await expect(save('d')).rejects.toThrow('rollback');
    expect(await save('d')).toBe('saved');
  });
});
