import type { LocationView } from '../../../modules/locations/contracts/location.contract';
import { formatPack } from '../../../modules/offers/pack/pack';
import type { ShowcaseEntry } from './card-model';

export const SHOWCASE_SEARCH_THRESHOLD = 6;

export function normalizeShowcaseQuery(value: string): string {
  return value.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
}

export function shouldShowShowcaseSearch(liveCardsCount: number, draftsCount: number): boolean {
  return liveCardsCount + draftsCount >= SHOWCASE_SEARCH_THRESHOLD;
}

function entryMatchesLocation(entry: ShowcaseEntry, locationId: string): boolean {
  if (entry.kind === 'card') {
    return entry.card.offers.some((offer) => offer.location.id === locationId);
  }
  return entry.draft.payload.points.some((point) => point.locationId === locationId);
}

export function countShowcaseByPoint(
  entries: readonly ShowcaseEntry[],
  locations: readonly Pick<LocationView, 'id' | 'name'>[],
): { total: number; byLocation: Record<string, number> } {
  const byLocation: Record<string, number> = {};
  for (const loc of locations) byLocation[loc.id] = 0;
  for (const entry of entries) {
    for (const loc of locations) {
      if (entryMatchesLocation(entry, loc.id)) {
        byLocation[loc.id] = (byLocation[loc.id] ?? 0) + 1;
      }
    }
  }
  return { total: entries.length, byLocation };
}

function entrySearchHaystack(entry: ShowcaseEntry, locationNames?: ReadonlyMap<string, string>): string {
  if (entry.kind === 'card') {
    const parts: string[] = [entry.card.lead.product.name];
    if (entry.card.lead.packLabel) parts.push(entry.card.lead.packLabel);
    if (entry.card.lead.sellerComment) parts.push(entry.card.lead.sellerComment);
    for (const offer of entry.card.offers) parts.push(offer.location.name);
    return normalizeShowcaseQuery(parts.join(' '));
  }
  const { payload } = entry.draft;
  const parts: string[] = [payload.title];
  if (payload.pack) {
    const packLabel = formatPack(payload.pack);
    if (packLabel) parts.push(packLabel);
  }
  if (payload.sellerComment) parts.push(payload.sellerComment);
  if (locationNames) {
    for (const point of payload.points) {
      const name = locationNames.get(point.locationId);
      if (name) parts.push(name);
    }
  }
  return normalizeShowcaseQuery(parts.join(' '));
}

export function filterShowcaseEntries(
  entries: readonly ShowcaseEntry[],
  opts: { query: string; locationId: string | null; locationNames?: ReadonlyMap<string, string> },
): ShowcaseEntry[] {
  const needle = normalizeShowcaseQuery(opts.query);
  return entries.filter((entry) => {
    if (opts.locationId && !entryMatchesLocation(entry, opts.locationId)) return false;
    if (!needle) return true;
    return entrySearchHaystack(entry, opts.locationNames).includes(needle);
  });
}
