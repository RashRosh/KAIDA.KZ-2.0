import type { NextRequest } from 'next/server';
import { resolveAdminSession } from '@/modules/admin/application/admin-rbac.service';
import { ADMIN_TEST_MODE_COOKIE_NAME } from '@/modules/admin/config/admin-rbac.config';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { readPhoto } from '@/modules/media/application/read-photo';
import { photoIdSchema, photoVariantSchema } from '@/modules/media/contracts/photo.contract';

export const runtime = 'nodejs';

function notFound() {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; variant: string }> },
): Promise<Response> {
  const params = await context.params;
  const id = photoIdSchema.safeParse(params.id);
  const variant = photoVariantSchema.safeParse(params.variant);
  if (!id.success || !variant.success) return notFound();

  try {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const admin = sessionToken ? await resolveAdminSession(sessionToken).catch(() => null) : null;
    const viewer = admin
      ? admin.user
      : sessionToken
        ? await resolveCurrentUser(sessionToken).catch(() => null)
        : null;
    const viewerTestModeActive = Boolean(admin && request.cookies.get(ADMIN_TEST_MODE_COOKIE_NAME)?.value === '1');
    const result = await readPhoto(id.data, variant.data, viewer?.id ?? null, {
      viewerIsOperator: admin !== null,
      viewerTestModeActive,
    });
    if (result.status === 'not_found') return notFound();
    return new Response(new Uint8Array(result.data), {
      status: 200,
      headers: {
        'Content-Type': 'image/webp',
        'X-Content-Type-Options': 'nosniff',
        // Photo files are immutable (a new photo is a new id), so a public copy may be cached for long.
        // Private / test-mode photos MUST NEVER be publicly cached.
        'Cache-Control': result.visibility === 'public' ? 'public, max-age=86400, immutable' : 'private, no-store',
        ...(result.visibility === 'public' ? {} : { Vary: 'Cookie' }),
      },
    });
  } catch {
    console.error('Photo read failed');
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
