import { connection } from 'next/server';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { SellerMore } from '../_components/SellerMore';

export default async function Page() {
  // The visit-outcome switch and support contact are read per request, not at build time.
  await connection();
  return <SellerMore complaintsEnabled={reportsEnabled()} supportTelegram={getSupportTelegramFromEnv()} />;
}
