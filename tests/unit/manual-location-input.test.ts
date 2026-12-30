import { describe, expect, it } from 'vitest';
import { inspectManualLocationInput, parseManualLocationInput } from '../../src/modules/locations/contracts/manual-location-input';

describe('Seller Location manual geo input', () => {
  it.each([
    ['geo:43,76', 'coordinates'],
    ['https://www.google.com/maps/@40,77/data=!3d43!4d76', 'google-maps'],
    ['https://google.com/maps?ll=43,76', 'google-maps'],
    ['https://google.com/maps?query=43,76', 'google-maps'],
    ['https://yandex.ru/maps/?whatshere%5Bpoint%5D=76,43', 'yandex-maps'],
    ['https://yandex.kz/maps/?pt=76,43', 'yandex-maps'],
    ['https://2gis.ru/geo/76,43', '2gis'],
  ])('recognizes %s without a network', (input, source) => {
    expect(inspectManualLocationInput(input)).toEqual({ kind: 'parsed', value: { latitude: 43, longitude: 76, source } });
  });

  it('distinguishes share links from arbitrary URLs and bad input', () => {
    const url = 'https://maps.app.goo.gl/abcd';
    expect(inspectManualLocationInput(url)).toEqual({ kind: 'short_link', provider: 'google-maps', url });
    for (const candidate of ['https://google.com/login', 'https://2gis.kz.example/abc', 'http://ya.cc/x', 'https://user@ya.cc/x']) {
      expect(inspectManualLocationInput(candidate).kind).toBe('unsupported_url');
    }
    expect(inspectManualLocationInput('bad').kind).toBe('invalid');
  });

  it.each([
    ['raw pair', '43.238949, 76.889709', { latitude: 43.238949, longitude: 76.889709, source: 'coordinates' }],
    ['raw pair with trailing label', '43.238949, 76.889709 Алматы', { latitude: 43.238949, longitude: 76.889709, source: 'coordinates' }],
    ['Google Maps path', 'https://www.google.com/maps/place/Almaty/@43.238949,76.889709,17z', { latitude: 43.238949, longitude: 76.889709, source: 'google-maps' }],
    ['Google Maps query', 'https://maps.google.com/?q=43.238949,76.889709', { latitude: 43.238949, longitude: 76.889709, source: 'google-maps' }],
    ['Yandex Maps ll', 'https://yandex.kz/maps/?ll=76.889709%2C43.238949&z=16', { latitude: 43.238949, longitude: 76.889709, source: 'yandex-maps' }],
    ['2GIS query', 'https://2gis.kz/almaty?m=76.889709%2C43.238949%2F16', { latitude: 43.238949, longitude: 76.889709, source: '2gis' }],
    ['2GIS geo path', 'https://2gis.kz/almaty/geo/70000001000000000/76.889709,43.238949', { latitude: 43.238949, longitude: 76.889709, source: '2gis' }],
  ])('parses %s', (_case, input, expected) => {
    expect(parseManualLocationInput(input)).toEqual(expected);
  });

  it.each([
    '',
    'not coordinates',
    '91, 76',
    'geo:1000,76',
    'geo:43,1000',
    'geo:invalid?label=43,76',
    'https://www.google.com/maps/@43,1000',
    'https://2gis.kz/geo/10000,43',
    '43, 181',
    'https://example.com/place/43.238949,76.889709',
    'https://goo.gl/maps/short-link-without-coordinates',
    'https://yandex.kz/maps/-/short-link',
    'https://2gis.kz/almaty/firm/short-link-without-coordinates',
  ])('rejects input that cannot be resolved locally: %s', (input) => {
    expect(parseManualLocationInput(input)).toBeNull();
  });
});
