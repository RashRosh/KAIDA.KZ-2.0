import { describe, expect, it } from 'vitest';
import { BOUNDING_BOX_PADDING_METERS, WHOLE_GLOBE_METERS, geoBoundingBox, isInsideBoundingBox } from '../../src/modules/geo/geo-bounding-box';
import { distanceMetersForRanking } from '../../src/modules/search/ranking/search-ranking';

// perf-search-geo: the index box around the buyer never loses a point the exact rounded Haversine filter keeps.
const R = 6_371_008.8;

// The standard spherical "destination point" formula: an independent way to place a point `meters` away at `bearing`.
function destination(from: { latitude: number; longitude: number }, meters: number, bearingDegrees: number) {
  const d = meters / R;
  const theta = bearingDegrees * Math.PI / 180;
  const phi1 = from.latitude * Math.PI / 180;
  const lambda1 = from.longitude * Math.PI / 180;
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(d) + Math.cos(phi1) * Math.sin(d) * Math.cos(theta));
  const lambda2 = lambda1 + Math.atan2(Math.sin(theta) * Math.sin(d) * Math.cos(phi1), Math.cos(d) - Math.sin(phi1) * Math.sin(phi2));
  const longitude = ((lambda2 * 180 / Math.PI + 540) % 360) - 180;
  return { latitude: phi2 * 180 / Math.PI, longitude };
}

function expectRingInside(center: { latitude: number; longitude: number }, radius: number) {
  const box = geoBoundingBox(center, radius);
  for (let bearing = 0; bearing < 360; bearing += 7.5) {
    const point = destination(center, radius + 0.49, bearing);
    // the exact filter keeps the point (rounded distance <= radius), so the box must keep it too
    expect(distanceMetersForRanking(center, point), `bearing ${bearing}`).toBeLessThanOrEqual(radius);
    expect(isInsideBoundingBox(box, point), `bearing ${bearing}`).toBe(true);
  }
  return box;
}

describe('geoBoundingBox', () => {
  it('Almaty: a padded latitude/longitude range that keeps the whole 5 km circle and drops far points', () => {
    const almaty = { latitude: 43.2636, longitude: 76.9568 };
    const box = expectRingInside(almaty, 5000);
    expect(box.longitude.kind).toBe('range');
    const latitudeDelta = (5000 + BOUNDING_BOX_PADDING_METERS) / R * 180 / Math.PI;
    expect(box.minLatitude).toBeCloseTo(almaty.latitude - latitudeDelta, 12);
    expect(box.maxLatitude).toBeCloseTo(almaty.latitude + latitudeDelta, 12);
    expect(isInsideBoundingBox(box, destination(almaty, 5200, 0))).toBe(false);
    expect(isInsideBoundingBox(box, destination(almaty, 5200, 90))).toBe(false);
    expect(isInsideBoundingBox(box, { latitude: 51.1694, longitude: 71.4491 })).toBe(false);
  });

  it('equator: longitude span equals the latitude span', () => {
    const box = expectRingInside({ latitude: 0, longitude: 0 }, 5000);
    expect(box.longitude).toEqual({ kind: 'range', min: -box.maxLatitude, max: box.maxLatitude });
  });

  it('high latitude keeps a wider longitude span; near a pole the box keeps every longitude', () => {
    const north = expectRingInside({ latitude: 80, longitude: 10 }, 5000);
    expect(north.longitude.kind).toBe('range');
    const pole = geoBoundingBox({ latitude: 89.8, longitude: 10 }, 5000);
    expect(pole.longitude).toEqual({ kind: 'all' });
    expectRingInside({ latitude: 89.8, longitude: 10 }, 5000);
    expect(geoBoundingBox({ latitude: -89.99, longitude: -170 }, 20_000).minLatitude).toBe(-90);
    expectRingInside({ latitude: -89.99, longitude: -170 }, 20_000);
  });

  it('antimeridian: the range wraps on both sides of ±180°', () => {
    const east = expectRingInside({ latitude: 10, longitude: 179.99 }, 5000);
    expect(east.longitude.kind).toBe('wrap');
    expect(isInsideBoundingBox(east, { latitude: 10, longitude: -179.99 })).toBe(true);
    expect(isInsideBoundingBox(east, { latitude: 10, longitude: 0 })).toBe(false);
    const west = expectRingInside({ latitude: -20, longitude: -179.99 }, 5000);
    expect(west.longitude.kind).toBe('wrap');
    expect(isInsideBoundingBox(west, { latitude: -20, longitude: 179.99 })).toBe(true);
    expect(isInsideBoundingBox(west, { latitude: -20, longitude: 90 })).toBe(false);
  });

  it('rounding boundary of the exact filter: 5000.4 m rounds to 5000 (kept), 5000.6 m to 5001 (dropped)', () => {
    const north = (meters: number) => ({ latitude: meters / R * 180 / Math.PI, longitude: 0 });
    expect(distanceMetersForRanking({ latitude: 0, longitude: 0 }, north(5000.4))).toBe(5000);
    expect(distanceMetersForRanking({ latitude: 0, longitude: 0 }, north(5000.6))).toBe(5001);
    // both lie inside the padded box: the box only narrows, the rounded distance decides
    const box = geoBoundingBox({ latitude: 0, longitude: 0 }, 5000);
    expect(isInsideBoundingBox(box, north(5000.4))).toBe(true);
    expect(isInsideBoundingBox(box, north(5000.6))).toBe(true);
  });

  it('a radius of half the circumference or more (also 2147483648 m, beyond int4) is the whole globe: no box', () => {
    for (const radius of [WHOLE_GLOBE_METERS, 2_147_483_648, Number.MAX_SAFE_INTEGER]) {
      expect(geoBoundingBox({ latitude: 43.26, longitude: 76.95 }, radius)).toEqual({ minLatitude: -90, maxLatitude: 90, longitude: { kind: 'all' } });
    }
    // the antipode of the center is still kept just below the threshold
    const box = geoBoundingBox({ latitude: 43.26, longitude: 76.95 }, 20_000_000);
    expect(isInsideBoundingBox(box, { latitude: -43.26, longitude: -103.05 })).toBe(true);
  });

  it('rejects a negative or non-finite radius', () => {
    expect(() => geoBoundingBox({ latitude: 0, longitude: 0 }, -1)).toThrow();
    expect(() => geoBoundingBox({ latitude: 0, longitude: 0 }, Number.NaN)).toThrow();
  });
});
