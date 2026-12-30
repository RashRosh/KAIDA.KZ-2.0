import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';
import { getSupportWhatsappFromEnv } from '@/modules/legal/support-whatsapp';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { listOwnedOffers } from '@/modules/offers/application/list-owned-offers';
import { SellerOffersSellerRequiredError } from '@/modules/offers/contracts/seller-offer.contract';
import { SellerMore } from '../_components/SellerMore';
import { archivedCards } from '../_components/archive-cards';

// seller-archive §4.3: the «Архив · N» row is counted here from the server session, so «Ещё» sends no seller
// request from the browser (a guest or a buyer-only account gets no row and no refused request).
async function archiveCountForSession(session: string | undefined): Promise<number | null> {
  if (!session) return null;
  try {
    const user = await resolveCurrentUser(session);
    if (!user) return null;
    return archivedCards(await listOwnedOffers(user.id)).length;
  } catch (error) {
    if (!(error instanceof SellerOffersSellerRequiredError)) console.error('Seller archive count loading failed');
    return null;
  }
}

export default async function Page() {
  // The visit-outcome switch, support contact and archive count are read per request, not at build time.
  await connection();
  const archiveCount = await archiveCountForSession((await cookies()).get(SESSION_COOKIE_NAME)?.value);
  return (
    <SellerMore
      complaintsEnabled={reportsEnabled()}
      supportTelegram={getSupportTelegramFromEnv()}
      supportWhatsapp={getSupportWhatsappFromEnv()}
      archiveCount={archiveCount}
    />
  );
}
