'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, type ReactNode } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import { pluralForm } from '@/i18n/format';
import type { BuyerSellerPoints } from '@/modules/search/application/get-buyer-seller-points';
import { OpeningStatusLine } from '../../../_components/OpeningHoursLine';
import { BuyerSellerRating } from '../../_ui/BuyerSellerRating';
import { BuyerScreen, cameFromList, markBuyerOfferOpened } from '../../_ui/buyer-ui';
import { SearchIcon } from '../../_ui/SearchIcon';
import { ShareButton } from '../../_ui/ShareButton';
import { MarketLocationLines } from '../../_ui/MarketLocationLines';
import offerStyles from '../../_ui/offer.module.css';
import styles from './seller-points.module.css';

function SellerPointsTop({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();

  return (
    <header className={`${offerStyles.tokens} ${offerStyles.top}`}>
      <Link
        href="/"
        className={offerStyles.iconButton}
        aria-label={t('offer.back')}
        data-testid="seller-points-back"
        onNavigate={(event) => {
          const sameOriginReferrer = document.referrer && new URL(document.referrer).origin === window.location.origin;
          if (window.history.length > 1 && (cameFromList() || sameOriginReferrer)) {
            event.preventDefault();
            router.back();
          }
        }}
      >
        <SearchIcon name="left" />
      </Link>
      <h1>{t('sellerPoints.title')}</h1>
      {children}
    </header>
  );
}

export function BuyerSellerPointsView({ sellerPoints }: { sellerPoints: BuyerSellerPoints }) {
  const { t } = useI18n();

  return (
    <BuyerScreen section="search" className={offerStyles.screen} nav={false} top={
      <SellerPointsTop>
        <ShareButton path={`/sellers/${sellerPoints.seller.id}`} title={sellerPoints.seller.displayName} />
      </SellerPointsTop>
    }>
      <main className={`body np ${offerStyles.body}`}>
        <div className={`${offerStyles.tokens} ${styles.wrap}`}>
          <section className={offerStyles.card} aria-labelledby="seller-points-name" data-testid="seller-points-card">
            <div className={offerStyles.kv}>
              <SearchIcon name="user" />
              <div>
                <h2 id="seller-points-name" className={styles.sellerTitle} data-testid="seller-points-name">
                  {sellerPoints.seller.displayName}
                </h2>
                <BuyerSellerRating rating={sellerPoints.sellerRating} />
              </div>
            </div>
          </section>

          <section className={offerStyles.section} aria-labelledby="seller-points-list-title">
            <h3 id="seller-points-list-title" className={styles.sectionHeading} data-testid="seller-points-count">
              {t('sellerPoints.pointsTitle', { count: sellerPoints.points.length })}
            </h3>
            <ul className={styles.sheet} role="list">
              {sellerPoints.points.map((point) => {
                const count = point.activeOffersCount;
                const offersCountLabel = t(`sellerPoints.offersCount.${pluralForm(count)}`, { count });
                return (
                  <li key={point.id}>
                    <Link
                      href={`/points/${point.id}`}
                      className={styles.pointRow}
                      data-testid="seller-point-row"
                      onNavigate={() => markBuyerOfferOpened()}
                    >
                      <div className={styles.pointContent}>
                        <h4 className={styles.pointTitle}>
                          {point.name.split(' · ').map((part, index, parts) => (
                            <Fragment key={index}>
                              {index > 0 && ' '}
                              <span className={styles.titlePart}>{index < parts.length - 1 ? `${part} ·` : part}</span>
                            </Fragment>
                          ))}
                        </h4>
                        <p className={offerStyles.caption}>{point.addressText}</p>
                        <MarketLocationLines market={point.market} testId="seller-point-market" landmarkTestId="seller-point-market-landmark" />
                        <div className={styles.meta}>
                          <OpeningStatusLine hours={point.openingHours} variant="offer" />
                          <span className={styles.metaCount}>· {offersCountLabel}</span>
                        </div>
                      </div>
                      <SearchIcon name="right" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </main>
    </BuyerScreen>
  );
}

export function SellerPointsUnavailable({ failed }: { failed: boolean }) {
  const { t } = useI18n();
  const router = useRouter();

  return (
    <BuyerScreen section="search" className={offerStyles.screen} nav={false} top={<SellerPointsTop />}>
      <main className={`body np ${offerStyles.body}`}>
        <div className={`${offerStyles.tokens} ${offerStyles.state}`}>
          {failed ? (
            <div className={offerStyles.errorNotice} role="alert" data-testid="seller-points-load-failed">
              <div>
                <SearchIcon name="alert" />
                <p><strong>{t('sellerPoints.loadFailedTitle')}</strong> {t('sellerPoints.loadFailedText')}</p>
              </div>
              <button type="button" className={offerStyles.secondary} onClick={() => router.refresh()}>
                <SearchIcon name="refresh" />
                {t('cabinet.retry')}
              </button>
            </div>
          ) : (
            <div className={`${offerStyles.empty} ${styles.empty}`} data-testid="seller-points-unavailable">
              <SearchIcon name="user" />
              <h2>{t('sellerPoints.unavailableTitle')}</h2>
              <p>{t('sellerPoints.unavailableText')}</p>
            </div>
          )}
          <Link href="/" className={offerStyles.primary}>{t('sellerPoints.toSearch')}</Link>
        </div>
      </main>
    </BuyerScreen>
  );
}
