// seller-photo-input D-3 = A: the source photos live only in the memory of this tab. A module variable survives
// client-side navigation to the drafts screen and disappears with a reload or the tab; nothing goes to any storage.
// The photos are private input: they are only shown back to the seller, never attached to a buyer offer.
let memo: { inputId: string; blobs: Blob[]; urls: string[] | null } | null = null;

function revoke() {
  for (const url of memo?.urls ?? []) URL.revokeObjectURL(url);
}

export function rememberPhotos(inputId: string, blobs: readonly Blob[]) {
  revoke();
  memo = { inputId, blobs: [...blobs], urls: null };
}

export function photosFor(inputId: string | null): Blob[] | null {
  return memo && inputId && memo.inputId === inputId ? memo.blobs : null;
}

// Object URLs for the viewer, made once per remembered set and revoked when it is replaced or forgotten.
export function photoUrlsFor(inputId: string | null): string[] {
  if (!memo || !inputId || memo.inputId !== inputId) return [];
  memo.urls ??= memo.blobs.map((blob) => URL.createObjectURL(blob));
  return memo.urls;
}

export function forgetPhotos() {
  revoke();
  memo = null;
}
