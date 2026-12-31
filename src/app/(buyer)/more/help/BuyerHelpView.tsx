'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/i18n/I18nProvider';
import { BuyerScreen } from '../../_ui/buyer-ui';
import { SearchIcon } from '../../_ui/SearchIcon';
import offerStyles from '../../_ui/offer.module.css';
import styles from './buyer-help.module.css';

const sections = [1, 2, 3, 4] as const;

function hasSameOriginBackEntry() {
  // The Navigation API includes client-side entries that document.referrer cannot see.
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

// §35 · «Как работает KAIDA»: question headings + concise direct answers + optional details disclosure;
// Back arrow returns to /more (or previous screen) while primary CTA opens Search `/`.
export function BuyerHelpView() {
  const { t } = useI18n();
  const router = useRouter();

  const top = (
    <header className={`${offerStyles.tokens} ${offerStyles.top} ${styles.top}`}>
      <Link
        href="/more"
        className={offerStyles.iconButton}
        aria-label={t('offer.back')}
        data-testid="buyer-help-back"
        onNavigate={(event) => {
          if (hasSameOriginBackEntry()) {
            event.preventDefault();
            router.back();
          }
        }}
      >
        <SearchIcon name="left" />
      </Link>
      <h1 className={styles.title}>{t('help.title')}</h1>
    </header>
  );

  return (
    <BuyerScreen section="more" className={offerStyles.screen} nav={false} top={top}>
      <main className={`body np ${offerStyles.body} ${offerStyles.tokens}`}>
        <div className={styles.content}>
          <div className={styles.sheet}>
            {sections.map((section) => (
              <section key={section} data-testid={`buyer-help-section-${section}`}>
                <h2>{t(`help.section${section}Title`)}</h2>
                <p>{t(`help.section${section}Body`)}</p>
                <details className={styles.details}>
                  <summary className={styles.summary}>
                    <span>{t('help.moreDetails')}</span>
                    <SearchIcon name="down" size={18} />
                  </summary>
                  <p className={styles.detailText}>{t(`help.section${section}Detail`)}</p>
                </details>
              </section>
            ))}
          </div>
          <Link href="/" className={offerStyles.primary} data-testid="buyer-help-to-search">
            {t('help.toSearch')}
          </Link>
        </div>
      </main>
    </BuyerScreen>
  );
}
