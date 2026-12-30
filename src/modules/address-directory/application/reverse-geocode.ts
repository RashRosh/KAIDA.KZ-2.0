import { getDatabase, type Database } from '../../../db/client';
import { geoBoundingBox } from '../../geo/geo-bounding-box';
import { haversineDistanceMeters } from '../../search/ranking/search-ranking';
import type { AddressDirectoryEntry } from '../contracts/address-directory.contract';
import { activeEntriesInBounds } from '../infrastructure/address-directory.repository';

export type ReverseGeocodeMatch = Pick<AddressDirectoryEntry, 'displayName' | 'addressText' | 'latitude' | 'longitude'> & {
  entryId: string;
  distanceMeters: number;
};

export function nearestAddresses(lat: number, lng: number, entries: AddressDirectoryEntry[], radius: number, limit = 3) {
  const center = { latitude: lat, longitude: lng };
  const candidates: ReverseGeocodeMatch[] = [];
  for (const { id, latitude, longitude, displayName, addressText } of entries) {
    const distanceMeters = haversineDistanceMeters(center, { latitude, longitude });
    if (distanceMeters <= radius) candidates.push({ entryId: id, displayName, addressText, latitude, longitude, distanceMeters });
  }
  candidates.sort((a, b) => a.distanceMeters - b.distanceMeters || (a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0));
  return { nearest: candidates[0] ?? null, candidates: candidates.slice(0, limit) };
}

export async function reverseGeocodeActiveAddressDirectory(
  lat: number, lng: number, options: { database?: Database; radiusMeters?: number; limit?: number } = {},
) {
  const radius = Math.min(1000, options.radiusMeters ?? 300);
  const limit = Math.min(3, options.limit ?? 3);
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180
    || !(radius > 0) || !Number.isInteger(limit) || limit < 1) throw new RangeError('Invalid reverse geocode parameters');
  const box = geoBoundingBox({ latitude: lat, longitude: lng }, radius);
  const entries = await activeEntriesInBounds(options.database ?? getDatabase(), box);
  return nearestAddresses(lat, lng, entries, radius, limit);
}
