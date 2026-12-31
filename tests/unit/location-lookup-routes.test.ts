import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../src/app/api/seller/locations/reverse-geocode/route';
import { POST } from '../../src/app/api/seller/locations/resolve-map-link/route';

const { session, allow, reverse } = vi.hoisted(() => ({ session: vi.fn(), allow: vi.fn(), reverse: vi.fn() }));
vi.mock('@/modules/sellers/application/pilot-seller-access', () => ({ isPilotSellerAllowed: allow }));
vi.mock('@/modules/identity/application/resolve-current-user', () => ({ resolveCurrentUser: session }));
vi.mock('@/modules/address-directory/application/reverse-geocode', () => ({ reverseGeocodeActiveAddressDirectory: reverse }));

const get = (params: string) => GET(new NextRequest('http://localhost/api/seller/locations/reverse-geocode?' + params));
const post = (origin = 'http://localhost') => POST(new NextRequest('http://localhost/api/seller/locations/resolve-map-link', {
  method: 'POST', headers: { origin }, body: JSON.stringify({ input: 'geo:43,76' }),
}));

beforeEach(() => {
  allow.mockResolvedValue(true);
  reverse.mockResolvedValue({ nearest: null, candidates: [] });
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe('seller lookup endpoints', () => {
  it('requires sign-in and same origin on writes', async () => {
    for (const response of [await get('lat=43&lng=76'), await post()]) {
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect((await post('https://foreign.example')).status).toBe(403);
  });

  describe.each([
    ['reverse-geocode', () => get('lat=43&lng=76')],
    ['resolve-map-link', () => post()],
  ] as const)('%s pilot access', (_route, call) => {
    it('refuses uninvited buyers before lookup', async () => {
      const buyer = { id: 'buyer', phoneE164: '+77000000001' };
      session.mockResolvedValue(buyer);
      allow.mockResolvedValue(false);
      const response = await call();
      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: {
        code: 'PILOT_SELLER_INVITE_ONLY', message: 'Кабинет продавца открыт по приглашению в пилот ASTAP.',
      } });
      expect(allow).toHaveBeenCalledWith(buyer);
      expect(reverse).not.toHaveBeenCalled();
    });

    it('fails closed when invitation checks are unavailable', async () => {
      session.mockResolvedValue({ id: 'buyer' });
      allow.mockRejectedValue(Error('offline'));
      const response = await call();
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: { code: 'AUTH_UNAVAILABLE', message: 'Не удалось проверить вход.' } });
      expect(reverse).not.toHaveBeenCalled();
    });

    it('accepts invited sellers before their first point', async () => {
      session.mockResolvedValue({ id: 'invited' });
      const response = await call();
      expect(response.status).toBe(200);
      expect(allow).toHaveBeenCalledWith({ id: 'invited' });
    });
  });

  it('rejects missing, ambiguous and out-of-range coordinates before querying', async () => {
    session.mockResolvedValue({ id: 'seller' });
    for (const params of ['lat=&lng=0', 'lat=43', 'lng=0', 'lat=90.1&lng=0', 'lat=2&lng=-181', 'lat=NaN&lng=0',
      'lat=0&lat=1&lng=2', 'lat=0x10&lng=76']) expect((await get(params)).status).toBe(400);
    expect(reverse).not.toHaveBeenCalled();
  });

  it('returns empty results and controlled failures without caching', async () => {
    session.mockResolvedValue({ id: 'seller' });
    const empty = { nearest: null, candidates: [] };
    reverse.mockResolvedValueOnce(empty).mockRejectedValueOnce(Error('offline'));
    const result = await get('lat=-90&lng=180');
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.json()).toEqual(empty);
    expect(reverse).toHaveBeenCalledWith(-90, 180);
    expect((await get('lat=0&lng=0')).status).toBe(503);
    expect(await (await post()).json()).toEqual({ resolved: true, location: { latitude: 43, longitude: 76, source: 'coordinates' } });
  });

  it('explains unavailable rate limiting in Russian', async () => {
    session.mockResolvedValue({ id: 'seller' });
    vi.stubEnv('PUBLIC_RATE_LIMIT_MODE', 'invalid');
    const result = await get('lat=43&lng=76');
    expect(result.status).toBe(503);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.json()).toMatchObject({ error: { code: 'RATE_LIMIT_UNAVAILABLE', message: expect.stringMatching(/[а-я]/i) } });
  });

  it('applies the configured perimeter limit with no-store', async () => {
    session.mockResolvedValue({ id: 'seller' });
    vi.stubEnv('PUBLIC_RATE_LIMIT_MODE', 'trusted-proxy');
    vi.stubEnv('IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX', 'a'.repeat(64));
    for (let n = 0; n < 60; n++) expect((await post()).status).toBe(200);
    const blocked = await post();
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED', message: expect.stringMatching(/[а-я]/i) } });
    expect(blocked.headers.get('cache-control')).toBe('no-store');
    expect(blocked.headers.has('retry-after')).toBe(true);
  });
});
