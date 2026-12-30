import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import {
  allowedMapProvider, inspectManualLocationInput, parseManualLocationInput, type ManualLocationInput,
} from '../contracts/manual-location-input';

type Resolution = { resolved: true; location: ManualLocationInput }
  | { resolved: false; reason: 'unsupported_url' | 'unresolved_short_link' | 'network_unavailable' };
type Hop = Pick<Response, 'status' | 'headers' | 'url' | 'body'>;
type FetchHop = (url: string, options: {
  method: 'HEAD' | 'GET'; redirect: 'manual'; signal: AbortSignal; address: LookupAddress;
}) => Promise<Hop>;
type Dependencies = {
  lookup?: (host: string, options: { all: true; verbatim: true }) => Promise<LookupAddress[]>;
  fetch?: FetchHop;
};

const excluded = new BlockList();
// IANA special-purpose ranges, multicast and reserved addresses.
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) excluded.addSubnet(ip, bits, 'ipv4');

const unicast = new BlockList();
unicast.addSubnet('2000::', 3, 'ipv6');
for (const [ip, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20],
] as const) excluded.addSubnet(ip, bits, 'ipv6');

function isPublic({ address, family }: LookupAddress) {
  if (address.includes('%') || isIP(address) !== family) return false;
  if (family === 4) return !excluded.check(address, 'ipv4');
  return family === 6 && unicast.check(address, 'ipv6') && !excluded.check(address, 'ipv6');
}

// Resolve exactly once. Connect to the vetted IP with the original TLS server name and Host.
// https.request never follows redirects and does not need a body reader.
const fetchPinned: FetchHop = (url, { method, signal, address }) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const req = request({
    hostname: address.address, family: address.family, servername: target.hostname, port: 443,
    headers: { Host: target.hostname }, path: target.pathname + target.search, agent: false, method, signal,
  }, (response) => {
    const location = response.headers.location;
    response.destroy();
    resolve({ url, status: response.statusCode ?? 0, headers: new Headers(location ? { location } : {}), body: null });
  });
  req.on('error', reject);
  req.end();
});

const unsupported = { resolved: false, reason: 'unsupported_url' } as const;
const unresolved = { resolved: false, reason: 'unresolved_short_link' } as const;

async function follow(url: URL, signal: AbortSignal, { lookup = dnsLookup, fetch = fetchPinned }: Dependencies): Promise<Resolution> {
  let method: 'HEAD' | 'GET' = 'HEAD';
  let redirects = 0;
  while (true) {
    signal.throwIfAborted();
    if (!allowedMapProvider(url)) return unsupported;
    const parsed = parseManualLocationInput(url.href);
    if (parsed) return { resolved: true, location: parsed };
    const addresses = await lookup(url.hostname, { all: true, verbatim: true });
    signal.throwIfAborted();
    if (!addresses.length) return { resolved: false, reason: 'network_unavailable' };
    if (!addresses.every(isPublic)) return unsupported;
    // Prefer IPv4 on dual-stack DNS answers for hosts without an IPv6 route.
    const address = addresses.find(({ family }) => family === 4) ?? addresses[0]!;
    const response = await fetch(url.href, { method, redirect: 'manual', signal, address });
    if (response.body) void response.body.cancel().catch(() => {});
    if (response.status === 405 && method === 'HEAD') {
      method = 'GET';
      continue;
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      if (!response.url) return unresolved;
      const final = new URL(response.url);
      if (!allowedMapProvider(final)) return unsupported;
      const location = parseManualLocationInput(final.href);
      return location ? { resolved: true, location } : unresolved;
    }
    const next = response.headers.get('location');
    if (!next || redirects >= 3) return unresolved;
    url = new URL(next, url);
    redirects++;
    method = 'HEAD';
  }
}

export async function resolveMapLink(input: string, dependencies: Dependencies = {}): Promise<Resolution> {
  const result = inspectManualLocationInput(input);
  if (result.kind === 'parsed') return { resolved: true, location: result.value };
  if (result.kind !== 'short_link') return unsupported;

  // One deadline for the entire redirect chain, including non-abortable DNS lookups.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    return await Promise.race([
      follow(new URL(result.url), controller.signal, dependencies),
      new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason))),
    ]);
  } catch {
    return { resolved: false, reason: 'network_unavailable' };
  } finally {
    clearTimeout(timer);
  }
}
