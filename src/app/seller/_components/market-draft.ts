import type { LocationMarketView, LocationType } from '@/modules/locations/contracts/location.contract';
import { isMarketLocationType } from '@/modules/locations/market/market-location';

// B-MARKET-TEXT: the point form's draft of the optional place inside a market and the body fields it sends.

export const OTHER_MARKET = 'other';

export type MarketDraft = {
  // '' (none), a directory market id, or OTHER_MARKET (D-1 = A)
  choice: string;
  customName: string;
  pavilion: string;
  row: string;
  stall: string;
  landmark: string;
};

export type MarketDirectoryOption = { id: string; slug: string; nameRu: string; nameKk: string; addressText: string };

export function emptyMarketDraft(): MarketDraft {
  return { choice: '', customName: '', pavilion: '', row: '', stall: '', landmark: '' };
}

export function marketDraftOf(market: LocationMarketView | null | undefined): MarketDraft {
  if (!market) return emptyMarketDraft();
  return {
    choice: market.marketId ?? (market.customName ? OTHER_MARKET : ''),
    customName: market.customName ?? '',
    pavilion: market.pavilion ?? '',
    row: market.row ?? '',
    stall: market.stall ?? '',
    landmark: market.landmark ?? '',
  };
}

const text = (value: string) => value.trim() || null;

// A market or pavilion point sends every field (an empty one clears it); other types send none — the server clears them.
export function marketPayload(type: LocationType, draft: MarketDraft) {
  if (!isMarketLocationType(type)) return {};
  const directory = draft.choice !== '' && draft.choice !== OTHER_MARKET;
  return {
    marketId: directory ? draft.choice : null,
    customMarketName: draft.choice === OTHER_MARKET ? text(draft.customName) : null,
    marketPavilion: text(draft.pavilion),
    marketRow: text(draft.row),
    marketStall: text(draft.stall),
    marketLandmark: text(draft.landmark),
  };
}

// The parts the shared formatter reads, with the directory names when the directory is loaded.
export function marketPartsOf(market: LocationMarketView | null | undefined, directory: readonly MarketDirectoryOption[]) {
  if (!market) return null;
  const entry = market.marketId ? directory.find((option) => option.id === market.marketId) : undefined;
  return {
    market: entry ? { nameRu: entry.nameRu, nameKk: entry.nameKk } : null,
    customName: market.customName,
    pavilion: market.pavilion,
    row: market.row,
    stall: market.stall,
    landmark: market.landmark,
  };
}