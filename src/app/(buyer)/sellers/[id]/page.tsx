import { z } from 'zod';
import { getRequestLocale } from '@/i18n/server';
import {
  getBuyerSellerPoints,
  type BuyerSellerPoints,
} from '@/modules/search/application/get-buyer-seller-points';
import { BuyerSellerPointsView, SellerPointsUnavailable } from './BuyerSellerPointsView';

export const dynamic = 'force-dynamic';

export default async function SellerPointsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const locale = await getRequestLocale();
  let sellerPoints: BuyerSellerPoints | null = null;
  let failed = false;

  if (z.uuid().safeParse(id).success) {
    try {
      sellerPoints = await getBuyerSellerPoints(id, { locale });
    } catch {
      console.error('Buyer seller points read failed');
      failed = true;
    }
  }

  return sellerPoints
    ? <BuyerSellerPointsView sellerPoints={sellerPoints} />
    : <SellerPointsUnavailable failed={failed} />;
}
