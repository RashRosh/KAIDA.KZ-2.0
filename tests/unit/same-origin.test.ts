import { describe, expect, it } from 'vitest';
import { sameOrigin } from '@/modules/perimeter/same-origin';

describe('sameOrigin unified proxy-aware CSRF guard (PH4)', () => {
  it('allows direct local HTTP browser requests whose Origin matches Host and URL scheme', () => {
    const req = new Request('http://127.0.0.1:3100/api/reports', {
      method: 'POST',
      headers: {
        Host: 'localhost:3100',
        Origin: 'http://localhost:3100',
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    expect(sameOrigin(req)).toBe(true);
  });

  it('allows HTTPS browser requests behind Caddy where internal URL is http://app:3000 and X-Forwarded-Proto is https', () => {
    const req = new Request('http://app:3000/api/offers/123/visit-outcome', {
      method: 'POST',
      headers: {
        Host: 'pilot.kaida.kz',
        Origin: 'https://pilot.kaida.kz',
        'X-Forwarded-Proto': 'https',
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    expect(sameOrigin(req)).toBe(true);
  });

  it('allows non-browser / server-side test calls that omit both Origin and Sec-Fetch-Site', () => {
    const req = new Request('http://127.0.0.1:3100/api/seller/photos', {
      method: 'POST',
      headers: { Host: '127.0.0.1:3100' },
    });
    expect(sameOrigin(req)).toBe(true);
  });

  it('rejects cross-site or same-site Sec-Fetch-Site even when Origin is omitted', () => {
    const crossSite = new Request('https://pilot.kaida.kz/api/auth/logout', {
      method: 'POST',
      headers: { Host: 'pilot.kaida.kz', 'Sec-Fetch-Site': 'cross-site' },
    });
    const sameSiteSubdomain = new Request('https://pilot.kaida.kz/api/auth/logout', {
      method: 'POST',
      headers: { Host: 'pilot.kaida.kz', 'Sec-Fetch-Site': 'same-site' },
    });
    expect(sameOrigin(crossSite)).toBe(false);
    expect(sameOrigin(sameSiteSubdomain)).toBe(false);
  });

  it('rejects Origin: null, foreign hosts, and protocol downgrades behind HTTPS proxy', () => {
    const nullOrigin = new Request('http://app:3000/api/favourites', {
      method: 'PUT',
      headers: {
        Host: 'pilot.kaida.kz',
        Origin: 'null',
        'X-Forwarded-Proto': 'https',
      },
    });
    const foreignOrigin = new Request('http://app:3000/api/favourites', {
      method: 'PUT',
      headers: {
        Host: 'pilot.kaida.kz',
        Origin: 'https://evil.example',
        'X-Forwarded-Proto': 'https',
      },
    });
    const httpDowngrade = new Request('http://app:3000/api/favourites', {
      method: 'PUT',
      headers: {
        Host: 'pilot.kaida.kz',
        Origin: 'http://pilot.kaida.kz',
        'X-Forwarded-Proto': 'https',
      },
    });
    expect(sameOrigin(nullOrigin)).toBe(false);
    expect(sameOrigin(foreignOrigin)).toBe(false);
    expect(sameOrigin(httpDowngrade)).toBe(false);
  });
});
