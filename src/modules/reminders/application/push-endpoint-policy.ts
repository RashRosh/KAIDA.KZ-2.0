import { isIP } from 'node:net';

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 5;

const EXACT_ALLOWED_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
] as const;

export function isAllowedWebPushEndpoint(rawUrl: string): boolean {
  if (!rawUrl || rawUrl.length > 2000) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.port !== '') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  if (!parsed.pathname || parsed.pathname === '/') return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || host.endsWith('.')) return false;
  if (isIP(host) !== 0 || host.startsWith('[')) return false;

  if (EXACT_ALLOWED_PUSH_HOSTS.has(host)) return true;

  for (const suffix of ALLOWED_PUSH_HOST_SUFFIXES) {
    if (host.endsWith(suffix) && host.length > suffix.length) {
      return true;
    }
  }
  return false;
}
