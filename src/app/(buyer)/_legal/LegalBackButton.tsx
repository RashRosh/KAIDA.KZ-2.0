'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AUTH_PHONE_DRAFT_STORAGE_KEY } from '../../_components/AuthModal';
import { SearchIcon } from '../_ui/SearchIcon';
import offerStyles from '../_ui/offer.module.css';

export type LegalBackAction = 'history-back' | 'close-tab' | 'push-login' | 'fallback-more';

export type LegalBackEnvironment = {
  hasSameOriginBack: boolean;
  hasLiveOpener: boolean;
  search: string;
  hasAuthPhoneDraft: boolean;
};

export function resolveLegalBackAction(env: LegalBackEnvironment): LegalBackAction {
  if (env.hasSameOriginBack) return 'history-back';
  if (env.hasLiveOpener) return 'close-tab';
  const fromParam = new URLSearchParams(env.search).get('from');
  if (fromParam === 'login' || (env.hasAuthPhoneDraft && fromParam !== 'more')) {
    return 'push-login';
  }
  return 'fallback-more';
}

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

function hasStoredAuthPhoneDraft(): boolean {
  try {
    return Boolean(window.sessionStorage.getItem(AUTH_PHONE_DRAFT_STORAGE_KEY)?.trim());
  } catch {
    return false;
  }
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
        const action = resolveLegalBackAction({
          hasSameOriginBack: hasSameOriginBackEntry(),
          hasLiveOpener: Boolean(window.opener && !window.opener.closed),
          search: window.location.search,
          hasAuthPhoneDraft: hasStoredAuthPhoneDraft(),
        });
        if (action === 'history-back') {
          event.preventDefault();
          router.back();
        } else if (action === 'close-tab') {
          event.preventDefault();
          window.close();
        } else if (action === 'push-login') {
          event.preventDefault();
          router.push('/login');
        }
      }}
    >
      <SearchIcon name="left" />
    </Link>
  );
}
