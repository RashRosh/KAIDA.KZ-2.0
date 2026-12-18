'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SearchIcon } from '../_ui/SearchIcon';
import offerStyles from '../_ui/offer.module.css';

function hasSameOriginBackEntry() {
  const { navigation } = window as Window & {
    navigation?: {
      currentEntry: NavigationHistoryEntry | null;
      entries(): NavigationHistoryEntry[];
    };
  };

  if (navigation) {
    const previous = navigation.entries()[(navigation.currentEntry?.index ?? 0) - 1];
    return Boolean(previous?.url && new URL(previous.url).origin === window.location.origin);
  }

  return window.history.length > 1 && Boolean(document.referrer)
    && new URL(document.referrer).origin === window.location.origin;
}

export function LegalBackButton({ label }: { label: string }) {
  const router = useRouter();

  return (
    <Link
      href="/more"
      className={offerStyles.iconButton}
      aria-label={label}
      data-testid="legal-back"
      onNavigate={(event) => {
        if (hasSameOriginBackEntry()) {
          event.preventDefault();
          router.back();
        }
      }}
    >
      <SearchIcon name="left" />
    </Link>
  );
}
