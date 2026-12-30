import { describe, expect, it } from 'vitest';
import { geoDraft, pinAt, selectAddress, changeAddress, confirmAddress, clearPin } from '../../src/app/seller/_components/point-form-state';

const pin = { latitude: 43.2, longitude: 76.8 };
const entry = { entryId: 'osm:n42', addressText: 'Абая, 12', latitude: 43.201, longitude: 76.802 };

describe('point address and pin', () => {
  it('synchronizes a directory selection, warns on edits and explicitly clears the old pin', () => {
    const selected = selectAddress(entry);
    expect(selected).toMatchObject({ addressText: 'Абая, 12', addressDirectoryEntryId: 'osm:n42',
      draftGeo: { latitude: 43.201, longitude: 76.802 }, draftGeoDirty: true });
    const edited = changeAddress(selected, 'Абая, 14');
    expect(edited).toMatchObject({ mismatch: true, addressDirectoryEntryId: null, draftGeo: selected.draftGeo });
    expect(clearPin(edited)).toMatchObject({ mismatch: false, draftGeo: null, draftGeoDirty: true, addressText: 'Абая, 14' });
  });
  it('accepts a nearby address without moving the GPS pin, or keeps the typed address', () => {
    const located = pinAt(geoDraft('Мой адрес'), pin);
    expect(located).toMatchObject({ draftGeo: pin, addressText: 'Мой адрес', draftGeoDirty: true });
    expect(confirmAddress(located, entry)).toMatchObject({
      draftGeo: pin, addressText: 'Абая, 12', addressDirectoryEntryId: 'osm:n42', mismatch: false,
    });
    expect(confirmAddress(located, null)).toMatchObject({
      draftGeo: pin, addressText: 'Мой адрес', addressDirectoryEntryId: null, mismatch: false,
    });
  });
});
