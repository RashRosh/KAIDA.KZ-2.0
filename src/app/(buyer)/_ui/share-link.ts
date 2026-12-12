import type { BuyerOfferPage } from '@/modules/search/application/get-buyer-offer';
import { priceBasisText } from '@/modules/offers/price-unit/price-basis';
import { formatAmount } from '../../_components/format-amount';

type SharePayload = { title: string; url: string };
type ShareEnvironment = {
  share?: (payload: SharePayload) => Promise<void>;
  writeText?: (url: string) => Promise<void>;
};

export function buildCanonicalShareUrl(origin: string, path: string): string {
  return origin + path.split(/[?#]/, 1)[0];
}

export function buildOfferShareTitle({ product, price, pack }: Pick<BuyerOfferPage, 'product' | 'price' | 'pack'>): string {
  if (price === null) return product.name;
  const basis = priceBasisText(price.unit, pack);
  return `${product.name} · ${formatAmount(price.amount)} ₸${basis ? ` ${basis}` : ''}`;
}

export async function sharePublicLink(
  payload: SharePayload,
  env?: ShareEnvironment,
): Promise<'shared' | 'aborted' | 'copied' | 'manual'> {
  try {
    const share = env ? env.share : globalThis.navigator?.share?.bind(navigator);
    if (share) {
      await share(payload);
      return 'shared';
    }
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError') {
      return 'aborted';
    }
  }

  try {
    const clipboard = env ? undefined : globalThis.navigator?.clipboard;
    const writeText = env ? env.writeText : clipboard?.writeText?.bind(clipboard);
    if (writeText) {
      await writeText(payload.url);
      return 'copied';
    }
  } catch {
    return 'manual';
  }
  return 'manual';
}
