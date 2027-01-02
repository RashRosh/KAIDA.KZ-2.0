import { cookies } from 'next/headers';
import { resolveAdminTestModeFromCookies } from '@/modules/admin/application/test-mode-session';
import { TestModeBanner } from './TestModeBanner';

export async function ServerTestModeBanner() {
  const cookieStore = await cookies();
  const resolution = await resolveAdminTestModeFromCookies(cookieStore);
  if (!resolution.active || !resolution.admin) return null;
  return <TestModeBanner role={resolution.admin.role} />;
}
