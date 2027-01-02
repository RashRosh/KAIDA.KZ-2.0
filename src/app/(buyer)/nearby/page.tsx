import { cookies } from 'next/headers';
import { resolveAdminTestModeFromCookies } from '@/modules/admin/application/test-mode-session';
import { NearbyFeed } from './NearbyFeed';

export const dynamic = 'force-dynamic';

// buyer-screens-mockup: «Рядом» inside the buyer phone frame.
export default async function NearbyPage() {
  const cookieStore = await cookies();
  const { active: testModeActive } = await resolveAdminTestModeFromCookies(cookieStore);
  return <NearbyFeed initialTestMode={testModeActive} />;
}
