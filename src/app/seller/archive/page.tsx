import { Suspense } from 'react';
import { SellerArchive } from '../_components/SellerArchive';

export const metadata = { robots: { index: false, follow: false } };

// seller-archive §4.3: «Архив» — opened from the showcase chip and from «Ещё»; `/seller?tab=archive` redirects here.
export default function Page() {
  return (
    <Suspense>
      <SellerArchive />
    </Suspense>
  );
}
