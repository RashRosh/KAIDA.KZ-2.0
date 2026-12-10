import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { SellerComplaints } from '../_components/SellerComplaints';

export const metadata = { robots: { index: false, follow: false } };

export default async function Page() {
  await connection();
  if (!reportsEnabled()) notFound();
  return <SellerComplaints />;
}
