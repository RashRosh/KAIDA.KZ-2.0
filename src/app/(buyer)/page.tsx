import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { countBuyerInterests } from '@/modules/interests/application/manage-interests';
import { SearchScreen } from './_ui/SearchScreen';
import { INTRO_SEEN_COOKIE, shouldShowFirstEntry } from './_ui/intro-marker';

// The ordinary Search (stage 6B): `/` never shows First Entry itself. Only the generic entry — no `q`, no intro
// marker — is sent to `/welcome`; `?q=` reopens the same results after Back and is never intercepted.
export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const [params, cookieStore] = await Promise.all([searchParams, cookies()]);
  const q = Array.isArray(params.q) ? params.q[0] : params.q;
  if (shouldShowFirstEntry({ hasQuery: Boolean(q), introSeen: cookieStore.get(INTRO_SEEN_COOKIE)?.value === '1' })) {
    redirect('/welcome');
  }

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

  return <SearchScreen initialInterestCount={initialInterestCount} hasSession={hasSession} />;
}
