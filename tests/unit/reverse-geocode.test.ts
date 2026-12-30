import { expect, it } from 'vitest';
import { nearestAddresses } from '../../src/modules/address-directory/application/reverse-geocode';

function entry(id: string, latitude: number, longitude: number) {
  return { id, latitude, longitude, displayName: id, addressText: 'Street', kind: 'address' as const };
}

it('uses exact distance inside the box, breaks ties by ID and caps candidates at three', () => {
  const entries = [entry('b', 0, 0.001), entry('c', 0, -0.001), entry('a', 0, 0.001),
    entry('far', 0.0025, 0.0025), entry('zero', 0, 0)];
  const result = nearestAddresses(0, 0, entries, 300);
  expect(result.candidates.map(c => c.entryId)).toEqual(['zero', 'a', 'b']);
  expect(result.nearest).toEqual({ entryId: 'zero', latitude: 0, longitude: 0, displayName: 'zero', addressText: 'Street', distanceMeters: 0 });
  expect(result.candidates[1]?.distanceMeters).toBeCloseTo(111.195, 2);
  expect(nearestAddresses(0, 0, [entries[3]!], 300)).toEqual({ nearest: null, candidates: [] });
});

it('covers the poles and crosses the date line without excluding nearby entries', () => {
  expect(nearestAddresses(89.999, 0, [entry('pole', 89.999, 180)], 300).nearest?.distanceMeters).toBeCloseTo(222.39, 2);
  expect(nearestAddresses(0, 179.999, [entry('other', 0, -179.999)], 300).nearest?.distanceMeters).toBeCloseTo(222.39, 2);
});
