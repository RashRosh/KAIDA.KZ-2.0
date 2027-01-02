import { cookies } from 'next/headers';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { countBuyerInterests } from '@/modules/interests/application/manage-interests';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { SearchScreen } from './_ui/SearchScreen';

// Direct Search Home: `/` always renders Search immediately for both first-time and returning visitors.
export default async function Home() {
  const cookieStore = await cookies();

  let initialInterestCount = 0;
  let hasSession = false;
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (sessionToken) {
    try {
      const user = await resolveCurrentUser(sessionToken);
      if (user) {
        hasSession = true;
        initialInterestCount = await countBuyerInterests(user.id);
      }
    } catch {
      // Search Home stays usable if the optional interest count read fails.
    }
  }

  return <SearchScreen initialInterestCount={initialInterestCount} hasSession={hasSession} reporting={reportsEnabled()} />;
}
