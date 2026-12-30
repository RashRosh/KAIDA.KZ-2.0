import { isIP } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { resolveMapLink } from '../../src/modules/locations/application/resolve-map-link';

const short = 'https://maps.app.goo.gl/share';
const target = 'https://www.google.com/maps?q=43,76&tracking=secret';
const publicIp = { address: '8.8.8.8', family: 4 };
const lookup = async () => [publicIp];
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
const success = { resolved: true, location: { latitude: 43, longitude: 76, source: 'google-maps' } };

describe('map link resolution', () => {
  it('stays offline for coordinates, unsafe URLs and arbitrary pages', async () => {
    const dns = vi.fn(lookup);
    const fetch = vi.fn();
    expect(await resolveMapLink(target, { lookup: dns, fetch })).toEqual(success);
    for (const input of ['http://ya.cc/x', 'https://ya.cc:444/x', 'https://foo@ya.cc/x',
      'https://127.0.0.1/x', 'https://ya.cc.evil/x', 'https://google.com/settings',
      'https://google.kz/settings', 'https://www.google.kz/settings', 'https://maps.yandex.kz.evil/x']) {
      expect(await resolveMapLink(input, { lookup: dns, fetch })).toMatchObject({ resolved: false });
    }
    expect(dns).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['0.0.0.0', '127.1.2.3', '10.1.2.3', '172.18.0.1', '192.168.1.1', '100.64.0.1',
    '169.254.169.254', '198.19.0.4', '203.0.113.4', '224.0.0.1', '240.0.0.1', '::', '::1',
    '::ffff:8.8.8.8', '::ffff:7f00:1', 'fe80::1', 'fd00::1', 'ff00::1', '2001:db8::1', '2002::1', '3fff::1',
  ])('refuses mixed DNS including %s', async (address) => {
    const fetch = vi.fn();
    expect(await resolveMapLink(short, { lookup: async () => [publicIp, { address, family: isIP(address) }], fetch }))
      .toEqual({ resolved: false, reason: 'unsupported_url' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['maps.yandex.ru', '/?ll=76,43', 'yandex-maps'],
    ['maps.yandex.kz', '/?pt=76,43', 'yandex-maps'],
    ['www.2gis.kz', '/geo/76,43', '2gis'],
    ['www.2gis.ru', '/geo/76,43', '2gis'],
    ['www.google.kz', '/maps?q=43,76', 'google-maps'],
    ['google.kz', '/maps/@43,76', 'google-maps'],
  ])('allows redirects through %s and stops at the pin', async (host, path, source) => {
    const dns = vi.fn(lookup);
    const fetch = vi.fn().mockResolvedValueOnce(redirect('https://' + host + '/maps/share'))
      .mockResolvedValueOnce(redirect(path));
    expect(await resolveMapLink(short, { lookup: dns, fetch })).toEqual({
      resolved: true, location: { latitude: 43, longitude: 76, source },
    });
    expect(dns).toHaveBeenLastCalledWith(host, { all: true, verbatim: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('pins IPv4 when DNS lists public IPv6 first', async () => {
    const lookup = async () => [{ address: '2606:4700:4700::1111', family: 6 }, publicIp];
    const fetch = vi.fn().mockResolvedValueOnce(redirect(target));
    expect(await resolveMapLink(short, { lookup, fetch })).toEqual(success);
    expect(fetch).toHaveBeenCalledWith(short, expect.objectContaining({ address: publicIp }));
  });

  it('checks each hop and never follows through to coordinates or exposes URL parameters', async () => {
    const dns = vi.fn(lookup);
    const fetch = vi.fn().mockResolvedValueOnce(redirect('/next')).mockResolvedValueOnce(redirect(target));
    expect(await resolveMapLink(short, { lookup: dns, fetch })).toEqual(success);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(dns).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'HEAD', redirect: 'manual', signal: expect.any(AbortSignal) });
  });

  it('rejects disallowed redirects before parsing and checks DNS on same-host redirects', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(redirect('http://www.google.com/maps?q=43,76'))
      .mockResolvedValueOnce(redirect('/next'));
    expect(await resolveMapLink(short, { lookup, fetch })).toMatchObject({ reason: 'unsupported_url' });
    const dns = vi.fn().mockResolvedValueOnce([publicIp]).mockResolvedValueOnce([{ address: '::1', family: 6 }]);
    expect(await resolveMapLink(short, { lookup: dns, fetch })).toMatchObject({ reason: 'unsupported_url' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rechecks DNS for GET only after 405 and cancels the body', async () => {
    const cancel = vi.fn();
    const dns = vi.fn(lookup);
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
    expect(await resolveMapLink(short, { lookup: dns, fetch })).toMatchObject({ reason: 'unresolved_short_link' });
    expect(dns).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].method).toBe('GET');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('accepts public IPv6 results, resolves the final URL and rejects unrelated redirect hosts', async () => {
    const lookup = async () => [{ address: '2606:4700:4700::1111', family: 6 }];
    const fetch = vi.fn().mockResolvedValueOnce({ status: 200, url: target, headers: new Headers() })
      .mockResolvedValueOnce(redirect('https://maps.google.example/?q=43,76'));
    expect(await resolveMapLink(short, { lookup, fetch })).toEqual(success);
    expect(await resolveMapLink(short, { lookup, fetch })).toMatchObject({ reason: 'unsupported_url' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('bounds redirect loops and degrades on failure or stuck DNS', async () => {
    const fetch = vi.fn(async () => redirect('/loop'));
    expect(await resolveMapLink(short, { lookup, fetch })).toMatchObject({ reason: 'unresolved_short_link' });
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(4);
    expect(await resolveMapLink(short, { lookup, fetch: async () => { throw Error(); } })).toMatchObject({ reason: 'network_unavailable' });
    vi.useFakeTimers();
    try {
      const pending = resolveMapLink(short, { lookup: () => new Promise(() => {}), fetch });
      await vi.advanceTimersByTimeAsync(3000);
      expect(await pending).toMatchObject({ reason: 'network_unavailable' });
    } finally { vi.useRealTimers(); }
  });
});
