import { NextResponse } from 'next/server';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

function expectedProtocol(request: Request, target: URL): string {
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwardedProto === 'https' || forwardedProto === 'http') {
    return `${forwardedProto}:`;
  }
  return target.protocol;
}

/**
 * Browser writes must come from this exact origin (`scheme + host`).
 * Behind Caddy TLS termination, `request.url` uses the internal `http://app:3000` listener,
 * while Caddy sets `Host` and overwrites `X-Forwarded-Proto` with the real client scheme (`https`).
 * Non-browser calls (e.g. Playwright `request.post` or CLI tests) may omit both `Origin` and `Sec-Fetch-Site`,
 * whereas cross-site browser requests are rejected via `Sec-Fetch-Site` and/or `Origin`.
 */
export function sameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;

  const origin = request.headers.get('origin');
  if (!origin) return true;

  try {
    const supplied = new URL(origin);
    const target = new URL(request.url);
    const expectedHost = request.headers.get('host') ?? target.host;
    return supplied.host === expectedHost && supplied.protocol === expectedProtocol(request, target);
  } catch {
    return false;
  }
}

export function forbiddenOriginResponse(code = 'FORBIDDEN'): Response {
  return NextResponse.json({ error: { code } }, { status: 403, headers: NO_STORE_HEADERS });
}
