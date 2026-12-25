export type SellerInputMethod = 'manual' | 'batch' | 'text' | 'voice' | 'photo' | 'price-list';

export const SELLER_INPUT_METHOD_KEY = 'kaida_seller_input_method';

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'setItem'>;

function defaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function availableSellerInputMethods(
  textInputEnabled: boolean,
  options?: { allowBatchCreate?: boolean; hasEditableOffers?: boolean; voiceInputEnabled?: boolean; photoInputEnabled?: boolean },
): SellerInputMethod[] {
  const methods: SellerInputMethod[] = ['manual'];
  // PH5b (pilot-seller-batch-access): when AI text input is off, restore showcase entry to non-AI /seller/batch.
  if (!textInputEnabled && options?.allowBatchCreate) methods.push('batch');
  if (textInputEnabled) methods.push('text');
  // seller-voice-input: voice drafts go through text input, so voice is offered only together with it.
  if (textInputEnabled && options?.voiceInputEnabled) methods.push('voice');
  // seller-photo-input: the same for photos of a price list or a shelf.
  if (textInputEnabled && options?.photoInputEnabled) methods.push('photo');
  if (options?.hasEditableOffers) methods.push('price-list');
  return methods;
}

export function readLastSellerInputMethod(storage?: StorageReader | null): SellerInputMethod | null {
  try {
    const target = storage === undefined ? defaultStorage() : storage;
    const raw = target?.getItem(SELLER_INPUT_METHOD_KEY);
    return raw === 'manual' || raw === 'batch' || raw === 'text' || raw === 'voice' || raw === 'photo' || raw === 'price-list' ? raw : null;
  } catch {
    return null;
  }
}

export function saveLastSellerInputMethod(method: SellerInputMethod, storage?: StorageWriter | null): void {
  try {
    const target = storage === undefined ? defaultStorage() : storage;
    target?.setItem(SELLER_INPUT_METHOD_KEY, method);
  } catch {
    // Private browsing or blocked storage must never break seller input.
  }
}

export function orderSellerInputMethods(
  available: readonly SellerInputMethod[],
  lastMethod: SellerInputMethod | null,
): { methods: SellerInputMethod[]; remembered: SellerInputMethod | null } {
  if (lastMethod && available.includes(lastMethod)) {
    return {
      methods: [lastMethod, ...available.filter((item) => item !== lastMethod)],
      remembered: lastMethod,
    };
  }
  return { methods: [...available], remembered: null };
}

// Only relative cabinet paths under /seller are accepted as return targets (open-redirect guard).
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const SAFE_SELLER_PATH = /^\/seller(?:\/|\?|$)/;

export function safeSellerBack(value: string | null | undefined, fallback = '/seller'): string {
  if (!value) return fallback;
  if (CONTROL_CHARS.test(value) || value.includes('\\') || value.startsWith('//')) return fallback;
  return SAFE_SELLER_PATH.test(value) ? value : fallback;
}

// CardEditor confirm screen uses `back=/seller/text-input/review` exclusively for text-review operations
// (availability/price/switch-on). Publishing a draft from CardEditor stays in normal card-publish mode.
export function safeCardConfirmBack(value: string | null | undefined): string {
  const safe = safeSellerBack(value, '/seller');
  return safe.startsWith('/seller/text-input/review') ? '/seller' : safe;
}

const SAFE_REOPEN = /^(?:new=1(?:&at=[0-9a-f-]+)?|(?:draft|edit|point)=[0-9a-f-]+)$/i;

export function isSafeSellerReopen(value: string | null | undefined): boolean {
  return Boolean(value && !CONTROL_CHARS.test(value) && SAFE_REOPEN.test(value));
}

export function buildConfirmEditHref(opts: {
  reopen: string | null;
  changeSetId: string;
  back: string;
  fromTextReview: boolean;
  isCreate: boolean;
  isBatch: boolean;
  action: string;
  targetOfferId: string | null;
}): string {
  const safeBack = safeSellerBack(opts.back, '/seller');
  if (isSafeSellerReopen(opts.reopen)) {
    const query = new URLSearchParams(opts.reopen!);
    query.set('from', opts.changeSetId);
    if (safeBack !== '/seller') query.set('back', safeBack);
    return `/seller?${query.toString()}`;
  }
  if (opts.fromTextReview) return safeBack;
  if (opts.isCreate) return `${safeBack}${safeBack.includes('?') ? '&' : '?'}new=1&from=${opts.changeSetId}`;
  if (opts.isBatch) return '/seller/batch';
  if (opts.action === 'update_offer' && opts.targetOfferId) {
    return `${safeBack}${safeBack.includes('?') ? '&' : '?'}edit=${opts.targetOfferId}&from=${opts.changeSetId}`;
  }
  return safeBack;
}
