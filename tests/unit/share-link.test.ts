import { describe, expect, it, vi } from 'vitest';
import { buildCanonicalShareUrl, buildOfferShareTitle, sharePublicLink } from '@/app/(buyer)/_ui/share-link';

describe('buildCanonicalShareUrl', () => {
  it.each(['/offers/123', '/offers/123?return=/favourites&preview=1#details', '/offers/123#details?return=/favourites'])(
    'shares only the public path from %s',
    (path) => expect(buildCanonicalShareUrl('https://kaida.example', path)).toBe('https://kaida.example/offers/123'),
  );
});

describe('buildOfferShareTitle', () => {
  const product = { id: null, name: 'Помидоры розовые' };
  const price = { amount: '1450.50', currency: 'KZT', unit: 'кг' } as const;

  it('formats the retail amount and unit', () => {
    expect(buildOfferShareTitle({ product, price })).toBe('Помидоры розовые · 1\u00a0450,5 ₸ /\u00a0кг');
    expect(buildOfferShareTitle({ product, price: { ...price, unit: null } })).toBe('Помидоры розовые · 1\u00a0450,5 ₸');
  });

  it('uses the pack as the price basis when present', () => {
    expect(buildOfferShareTitle({ product, price, pack: '800 г' })).toBe('Помидоры розовые · 1\u00a0450,5 ₸ /\u00a0800\u00a0г');
  });

  it('uses only the name for a wholesale-only offer', () => {
    expect(buildOfferShareTitle({ product, price: null, pack: '800 г' })).toBe('Помидоры розовые');
  });
});

describe('sharePublicLink', () => {
  const payload = { title: 'Помидоры розовые', url: 'https://kaida.example/offers/123' };

  it('sends the title and URL through native share', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    await expect(sharePublicLink(payload, { share, writeText })).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith(payload);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('leaves the clipboard alone when native share is cancelled', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError'));
    const writeText = vi.fn();
    await expect(sharePublicLink(payload, { share, writeText })).resolves.toBe('aborted');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('copies only the URL after a native share failure', async () => {
    const share = vi.fn().mockRejectedValue(new Error('Share unavailable'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    await expect(sharePublicLink(payload, { share, writeText })).resolves.toBe('copied');
    expect(writeText).toHaveBeenCalledWith(payload.url);
  });

  it('offers manual copying if the clipboard rejects the write or is unavailable', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard unavailable'));
    await expect(sharePublicLink(payload, { writeText })).resolves.toBe('manual');
    await expect(sharePublicLink(payload, {})).resolves.toBe('manual');
  });
});
