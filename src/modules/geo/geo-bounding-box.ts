import type { BuyerLocation } from '../search/contracts/buyer-location.contract';
import { EARTH_MEAN_RADIUS_METERS } from '../search/ranking/search-ranking';

// perf-search-geo: a coarse latitude/longitude box that holds every point within `radiusMeters` of `center` on the same
// sphere as the Haversine distance of Search and Nearby. It only narrows the rows the database reads (an index range);
// the exact rounded distance still decides. The box is padded so it can never cut off a point the exact filter keeps.
export const BOUNDING_BOX_PADDING_METERS = 50;

// Close to a pole the longitude span of the box degenerates; from this latitude on the box keeps every longitude.
const POLE_LATITUDE_LIMIT = 89.5;

// At least half the circumference of the Haversine sphere (pi * 6,371,008.8 m = 20,015,087 m), rounded up.
export const WHOLE_GLOBE_METERS = 20_020_000;

export type LongitudeRange =
  | { kind: 'all' }
  // min <= longitude <= max
  | { kind: 'range'; min: number; max: number }
  // the box crosses the antimeridian: longitude >= min OR longitude <= max
  | { kind: 'wrap'; min: number; max: number };

export type GeoBoundingBox = {
  minLatitude: number;
  maxLatitude: number;
  longitude: LongitudeRange;
};

function degrees(radians: number): number {
  return radians * 180 / Math.PI;
}

export function geoBoundingBox(center: BuyerLocation, radiusMeters: number): GeoBoundingBox {
  if (!Number.isFinite(radiusMeters) || radiusMeters < 0) throw new Error('Bounding box radius must be a non-negative number of meters');
  // A circle wider than half the Earth's circumference (about 20,015 km) holds every point: no box at all.
  if (radiusMeters + BOUNDING_BOX_PADDING_METERS >= WHOLE_GLOBE_METERS) return { minLatitude: -90, maxLatitude: 90, longitude: { kind: 'all' } };
  const angular = (radiusMeters + BOUNDING_BOX_PADDING_METERS) / EARTH_MEAN_RADIUS_METERS;
  const latitudeDelta = degrees(angular);
  const minLatitude = Math.max(-90, center.latitude - latitudeDelta);
  const maxLatitude = Math.min(90, center.latitude + latitudeDelta);

  const cosLatitude = Math.cos(center.latitude * Math.PI / 180);
  if (Math.abs(center.latitude) + latitudeDelta >= POLE_LATITUDE_LIMIT || angular >= Math.PI / 2 || Math.sin(angular) >= cosLatitude) {
    return { minLatitude, maxLatitude, longitude: { kind: 'all' } };
  }
  // the widest longitude offset of a spherical cap of angular radius `angular` around the center
  const longitudeDelta = degrees(Math.asin(Math.sin(angular) / cosLatitude));
  if (longitudeDelta >= 180) return { minLatitude, maxLatitude, longitude: { kind: 'all' } };
  const min = center.longitude - longitudeDelta;
  const max = center.longitude + longitudeDelta;
  if (min < -180) return { minLatitude, maxLatitude, longitude: { kind: 'wrap', min: min + 360, max } };
  if (max > 180) return { minLatitude, maxLatitude, longitude: { kind: 'wrap', min, max: max - 360 } };
  return { minLatitude, maxLatitude, longitude: { kind: 'range', min, max } };
}

export function isInsideBoundingBox(box: GeoBoundingBox, point: BuyerLocation): boolean {
  if (point.latitude < box.minLatitude || point.latitude > box.maxLatitude) return false;
  const { longitude } = box;
  if (longitude.kind === 'all') return true;
  if (longitude.kind === 'range') return point.longitude >= longitude.min && point.longitude <= longitude.max;
  return point.longitude >= longitude.min || point.longitude <= longitude.max;
}
