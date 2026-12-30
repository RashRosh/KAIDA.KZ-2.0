import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { resolveMapLink } from '@/modules/locations/application/resolve-map-link';
import { fail, noStore } from '../../points/_shared';
import { lookupFailure } from '../_lookup';

export const runtime = 'nodejs';
const mapInput = z.object({ input: z.string().trim().min(1).max(4096) }).strict();

export async function POST(request: NextRequest) {
  const failure = await lookupFailure(request);
  if (failure) return failure;
  const parsed = mapInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail('INVALID_MAP_LINK', 'Проверьте ссылку.', 400);
  return NextResponse.json(await resolveMapLink(parsed.data.input), { headers: noStore });
}
