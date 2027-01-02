import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { resolveAdminSession } from '@/modules/admin/application/admin-rbac.service';
import { ADMIN_TEST_MODE_COOKIE_NAME, maskAdminPhone } from '@/modules/admin/config/admin-rbac.config';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { OperatorAccessView } from './OperatorAccessView';

export const metadata: Metadata = {
  title: 'ASTAP · Доступ и TEST MODE',
  robots: { index: false, follow: false },
};

export default async function OperatorAccessPage() {
  await connection();
  const cookieStore = await cookies();
  const admin = await resolveAdminSession(cookieStore.get(SESSION_COOKIE_NAME)?.value).catch(() => null);
  if (!admin) notFound();

  const testModeActive = cookieStore.get(ADMIN_TEST_MODE_COOKIE_NAME)?.value === '1';

  return (
    <OperatorAccessView
      initialMe={{
        role: admin.role,
        source: admin.source,
        maskedPhone: maskAdminPhone(admin.user.phoneE164),
        testModeActive,
        stepUpFresh: admin.stepUpFresh,
        stepUpExpiresAt: admin.stepUpExpiresAt.toISOString(),
        stepUpMaxAgeSeconds: admin.stepUpMaxAgeSeconds,
      }}
    />
  );
}
