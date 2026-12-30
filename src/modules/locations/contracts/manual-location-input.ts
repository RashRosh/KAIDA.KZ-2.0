import type { LocationGeo } from './location.contract';

export type ManualLocationInput = LocationGeo & {
  source: 'coordinates' | '2gis' | 'google-maps' | 'yandex-maps';
};

const COORDINATE_PAIR = /(?:^|[^\d.-])(-?\d{1,3}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)(?![\d.])/;

function geo(latitude: number, longitude: number, source: ManualLocationInput['source']): ManualLocationInput | null {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude, source };
}

function pair(value: string): [number, number] | null {
  const match = COORDINATE_PAIR.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

function isGoogleMaps(hostname: string) {
  return hostname === 'google.com'
    || hostname.endsWith('.google.com')
    || hostname.startsWith('google.')
    || hostname.startsWith('maps.google.');
}

function isYandexMaps(hostname: string) {
  return hostname === 'yandex.ru'
    || hostname.endsWith('.yandex.ru')
    || hostname.startsWith('yandex.')
    || hostname.startsWith('maps.yandex.');
}

function isTwoGis(hostname: string) {
  return hostname.startsWith('2gis.') || hostname.includes('.2gis.');
}

/**
 * Parses only self-contained coordinates. Short map links intentionally stay invalid:
 * resolving them would require a network request to an external map provider.
 */
export function parseManualLocationInput(input: string): ManualLocationInput | null {
  const value = input.trim();
  if (!value) return null;

  if (/^geo:/i.test(value)) {
    const uri = /^geo:\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)(?=$|[,;?])/i.exec(value);
    return uri ? geo(Number(uri[1]), Number(uri[2]), 'coordinates') : null;
  }

  if (!/^https?:\/\//i.test(value)) {
    const coordinates = pair(value);
    return coordinates ? geo(coordinates[0], coordinates[1], 'coordinates') : null;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  const decoded = (() => {
    try { return decodeURIComponent(`${url.pathname}${url.search}${url.hash}`); }
    catch { return `${url.pathname}${url.search}${url.hash}`; }
  })();

  if (isGoogleMaps(hostname) || hostname === 'maps.app.goo.gl' || hostname === 'goo.gl') {
    // A place pin is more precise than the camera centre in the same link.
    const pin = /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)(?![\d.])/.exec(decoded);
    if (pin) return geo(Number(pin[1]), Number(pin[2]), 'google-maps');
    const at = /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)(?![\d.])/.exec(decoded);
    if (at) return geo(Number(at[1]), Number(at[2]), 'google-maps');
    const query = url.searchParams.get('q') ?? url.searchParams.get('query') ?? url.searchParams.get('ll');
    const coordinates = query ? pair(query) : null;
    return coordinates ? geo(coordinates[0], coordinates[1], 'google-maps') : null;
  }

  if (isYandexMaps(hostname) || hostname === 'ya.cc') {
    const coordinates = pair(url.searchParams.get('whatshere[point]') ?? url.searchParams.get('pt') ?? url.searchParams.get('ll') ?? '');
    return coordinates ? geo(coordinates[1], coordinates[0], 'yandex-maps') : null;
  }

  if (isTwoGis(hostname)) {
    const queryCoordinates = pair(url.searchParams.get('m') ?? '');
    if (queryCoordinates) return geo(queryCoordinates[1], queryCoordinates[0], '2gis');
    const pathCoordinates = pair(decoded);
    return pathCoordinates ? geo(pathCoordinates[1], pathCoordinates[0], '2gis') : null;
  }

  return null;
}

type Provider = Exclude<ManualLocationInput['source'], 'coordinates'>;
export type ManualLocationInspection =
  | { kind: 'parsed'; value: ManualLocationInput }
  | { kind: 'short_link'; provider: Provider; url: string }
  | { kind: 'unsupported_url' }
  | { kind: 'invalid' };

// Network access is deliberately narrower than local coordinate parsing.
export function allowedMapProvider(url: URL): Provider | null {
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  switch (url.hostname) {
    case 'go.2gis.com': case '2gis.kz': case '2gis.ru':
    case 'www.2gis.kz': case 'www.2gis.ru': return '2gis';
    case 'goo.gl': case 'maps.app.goo.gl': case 'maps.google.com':
    case 'www.google.com': case 'google.com':
    case 'www.google.kz': case 'google.kz': return 'google-maps';
    case 'ya.cc': case 'yandex.ru': case 'yandex.kz':
    case 'maps.yandex.ru': case 'maps.yandex.kz': return 'yandex-maps';
    default: return null;
  }
}

export function inspectManualLocationInput(input: string): ManualLocationInspection {
  const value = parseManualLocationInput(input);
  if (value) return { kind: 'parsed', value };
  let url: URL;
  try { url = new URL(input); } catch { return { kind: 'invalid' }; }
  const provider = allowedMapProvider(url);
  const needsMapsPath = ['www.google.com', 'google.com', 'www.google.kz', 'google.kz', 'goo.gl', 'yandex.ru', 'yandex.kz'].includes(url.hostname);
  const share = needsMapsPath ? /^\/maps(?:\/.+|\?)/.test(url.pathname + url.search)
    : url.pathname.length > 1 || url.search.length > 1;
  if (!provider || !share) return { kind: 'unsupported_url' };
  return { kind: 'short_link', provider, url: url.href };
}
