import { connection } from 'next/server';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { SellerMore } from '../_components/SellerMore';

export default async function Page() {
  // The visit-outcome switch is read per request, not at build time.
  await connection();
  return <SellerMore complaintsEnabled={reportsEnabled()} />;
}
