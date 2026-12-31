import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';
import { getSupportWhatsappFromEnv } from '@/modules/legal/support-whatsapp';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { resolveCurrentUser } from '@/modules/identity/application/resolve-current-user';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { listOwnedOffers } from '@/modules/offers/application/list-owned-offers';
import { SellerOffersSellerRequiredError } from '@/modules/offers/contracts/seller-offer.contract';
import { listSellerComplaints } from '@/modules/seller-rating/application/seller-complaints';
import { getOwnedSeller } from '@/modules/sellers/application/get-owned-seller';
import { SellerMore } from '../_components/SellerMore';
import { archivedCards } from '../_components/archive-cards';

type SellerMoreServerData = {
  archiveCount: number | null;
  hasPoints: boolean;
  awaitingComplaintsCount: number | null;
};

// seller-archive §4.3 + NAV+MORE+ICONS Wave 2B: compute archive count, point presence, and real awaiting complaints
// count from the server session so «Ещё» makes no refused seller requests for guests or buyer-only accounts.
async function sellerMoreDataForSession(
  session: string | undefined,
  complaintsEnabled: boolean,
): Promise<SellerMoreServerData> {
  if (!session) return { archiveCount: null, hasPoints: false, awaitingComplaintsCount: null };
  try {
    const user = await resolveCurrentUser(session);
    if (!user) return { archiveCount: null, hasPoints: false, awaitingComplaintsCount: null };
    const seller = await getOwnedSeller(user.id);
    if (!seller) return { archiveCount: null, hasPoints: false, awaitingComplaintsCount: null };

    const [archiveCount, awaitingComplaintsCount] = await Promise.all([
      listOwnedOffers(user.id)
        .then((offers) => archivedCards(offers).length)
        .catch((error) => {
          if (!(error instanceof SellerOffersSellerRequiredError)) console.error('Seller archive count loading failed');
          return null;
        }),
      complaintsEnabled
        ? listSellerComplaints(seller.id)
            .then((view) => (view.awaitingCount > 0 ? view.awaitingCount : null))
            .catch(() => {
              console.error('Seller complaints count loading failed');
              return null;
            })
        : Promise.resolve(null),
    ]);

    return { archiveCount, hasPoints: seller.locations.length > 0, awaitingComplaintsCount };
  } catch {
    console.error('Seller more session data loading failed');
    return { archiveCount: null, hasPoints: false, awaitingComplaintsCount: null };
  }
}

export default async function Page() {
  // The visit-outcome switch, support contact, archive count, points presence and complaints count are read per request.
  await connection();
  const complaintsEnabled = reportsEnabled();
  const data = await sellerMoreDataForSession(
    (await cookies()).get(SESSION_COOKIE_NAME)?.value,
    complaintsEnabled,
  );
  return (
    <SellerMore
      complaintsEnabled={complaintsEnabled}
      supportTelegram={getSupportTelegramFromEnv()}
      supportWhatsapp={getSupportWhatsappFromEnv()}
      archiveCount={data.archiveCount}
      hasPoints={data.hasPoints}
      awaitingComplaintsCount={data.awaitingComplaintsCount}
    />
  );
}
