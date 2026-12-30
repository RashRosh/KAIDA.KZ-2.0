import type { LocationGeo } from '@/modules/locations/contracts/location.contract';

export type AddressMatch = LocationGeo & { entryId: string; addressText: string };

export function geoDraft(addressText = '', draftGeo: LocationGeo | null = null) {
  return {
    addressText, addressDirectoryEntryId: null as string | null, draftGeo,
    draftGeoDirty: false, mismatch: false,
  };
}

type GeoDraft = ReturnType<typeof geoDraft>;

export function changeAddress(state: GeoDraft, addressText: string): GeoDraft {
  return { ...state, addressText, addressDirectoryEntryId: null, mismatch: !!state.draftGeo };
}

export function selectAddress(entry: AddressMatch): GeoDraft {
  const { latitude, longitude, addressText, entryId } = entry;
  return { ...geoDraft(addressText, { latitude, longitude }), addressDirectoryEntryId: entryId, draftGeoDirty: true };
}

export function clearPin(state: GeoDraft): GeoDraft {
  return { ...geoDraft(state.addressText), draftGeoDirty: true };
}

export function pinAt(state: GeoDraft, { latitude, longitude }: LocationGeo): GeoDraft {
  return { ...geoDraft(state.addressText, { latitude, longitude }), draftGeoDirty: true };
}

// A reverse lookup proposes text only. The seller's pin remains authoritative.
export function confirmAddress(state: GeoDraft, entry: AddressMatch | null): GeoDraft {
  return { ...state, addressText: entry?.addressText ?? state.addressText,
    addressDirectoryEntryId: entry?.entryId ?? null, mismatch: false };
}
