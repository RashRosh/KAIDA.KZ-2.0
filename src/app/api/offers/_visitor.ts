import { randomUUID } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { visitorKeyHashForGuest } from '@/modules/moderation/application/visit-outcomes';

// Anonymous browser key (visit-outcome §2.1): HttpOnly cookie, only its keyed hash reaches the database.
export const VISITOR_COOKIE_NAME = 'kaida_visitor';
const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const uuidSchema = z.uuid();

function visitorSecret(): string {
  return process.env.IDENTITY_OTP_HMAC_SECRET_HEX || 'kaida-local-visitor-fallback-secret';
}

function cookieSecure(): boolean {
  if (process.env.IDENTITY_COOKIE_SECURE === 'false') return false;
  if (process.env.IDENTITY_COOKIE_SECURE === 'true') return true;
  return process.env.NODE_ENV === 'production';
}

export function existingVisitorToken(request: NextRequest): string | null {
  const existing = request.cookies.get(VISITOR_COOKIE_NAME)?.value;
  return existing && uuidSchema.safeParse(existing).success ? existing : null;
}

// The existing browser key, or a new one that the caller must set with `setVisitorCookie`.
export function visitorToken(request: NextRequest): { token: string; minted: boolean } {
  const existing = existingVisitorToken(request);
  return existing ? { token: existing, minted: false } : { token: randomUUID(), minted: true };
}

export function guestKeyHash(token: string): string {
  return visitorKeyHashForGuest(token, visitorSecret());
}

export function setVisitorCookie(response: NextResponse, token: string) {
  response.cookies.set(VISITOR_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    path: '/',
    maxAge: VISITOR_COOKIE_MAX_AGE,
  });
}
