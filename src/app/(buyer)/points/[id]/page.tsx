import { cookies } from 'next/headers';
import { z } from 'zod';
import { getRequestLocale } from '@/i18n/server';
import { resolveAdminTestModeFromCookies } from '@/modules/admin/application/test-mode-session';
import {
  getBuyerPointStorefront,
  type BuyerPointStorefront,
} from '@/modules/search/application/get-buyer-point-storefront';
import { BuyerPointStorefrontView, PointStorefrontUnavailable } from './BuyerPointStorefrontView';

export const dynamic = 'force-dynamic';

// B-POINT-STOREFRONT: public storefront of one trading point.
// Returns the unavailable state if the point does not exist or has zero currently buyer-visible offers.
export default async function PointStorefrontPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [locale, cookieStore] = await Promise.all([getRequestLocale(), cookies()]);
  const { active: testModeActive } = await resolveAdminTestModeFromCookies(cookieStore);
  let storefront: BuyerPointStorefront | null = null;
  let failed = false;
  if (z.uuid().safeParse(id).success) {
    try {
      storefront = await getBuyerPointStorefront(id, { locale, includeTestMode: testModeActive });
    } catch {
      console.error('Buyer point storefront read failed');
      failed = true;
    }
  }
  return storefront
    ? <BuyerPointStorefrontView storefront={storefront} />
    : <PointStorefrontUnavailable failed={failed} />;
}
