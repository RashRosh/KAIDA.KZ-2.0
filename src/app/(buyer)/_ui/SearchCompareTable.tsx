'use client';

import Link from 'next/link';
import type { DistanceBasis } from '@/modules/geo/distance-basis';
import { useI18n } from '../../../i18n/I18nProvider';
import type { SearchOffer } from '../../../modules/search/contracts/search.contract';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import { priceBasisText } from '../../../modules/offers/price-unit/price-basis';
import { BrandMark } from '../../_components/BrandMark';
import { formatAmount } from '../../_components/format-amount';
import { KaidaIcon } from '../../_components/KaidaIcon';
import { formatDistance, markBuyerOfferOpened } from './buyer-ui';
import { displayedDistance, rememberOfferDistance } from './offer-distance';
import { ConfirmationBadge } from './SearchResultCard';
import { WholesaleLine } from './WholesaleLine';
import styles from './search-results.module.css';

export function SearchCompareTable({
  offers,
  distanceBasis,
  describedBy,
  renderHeart,
}: {
  offers: readonly SearchOffer[];
  distanceBasis?: DistanceBasis;
  describedBy?: string;
  renderHeart: (offer: SearchOffer, className: string) => React.ReactNode;
}) {
  const { t } = useI18n();
  const hasDistance = offers.some((offer) => displayedDistance(offer, distanceBasis) !== undefined);

  return (
    <div
      className={styles.compareWrap}
      role="region"
      aria-label={t('search.viewCompare')}
      aria-describedby={describedBy}
      tabIndex={0}
      data-testid="search-compare-table"
      data-has-distance={hasDistance ? 'true' : 'false'}
    >
      <table className={styles.compareTable}>
        <thead>
          <tr>
            <th scope="col" className={styles.compareColProduct}>{t('search.colProduct')}</th>
            <th scope="col" className={styles.compareColPrice}>{t('search.colPrice')}</th>
            <th scope="col" className={styles.compareColPoint}>{t('search.colPoint')}</th>
            <th scope="col" className={styles.compareColFreshness}>{t('search.colFreshness')}</th>
            {hasDistance && (
              <th scope="col" className={styles.compareColDistance}>{t('search.colDistance')}</th>
            )}
            <th scope="col" className={styles.compareColActions}>{t('search.colActions')}</th>
          </tr>
        </thead>
        <tbody>
          {offers.map((offer) => {
            const detailHref = `/offers/${offer.id}`;
            const distance = displayedDistance(offer, distanceBasis);
            const basis = offer.price ? priceBasisText(offer.price.unit, offer.pack) : null;
            const marketName = offer.location.market?.marketName ?? null;
            const showMarket = marketName !== null
              && !offer.location.name.toLocaleLowerCase().includes(marketName.toLocaleLowerCase());
            const submeta = [offer.location.addressText, offer.seller.displayName].filter(Boolean).join(' · ');
            const onNavigate = () => {
              markBuyerOfferOpened();
              rememberOfferDistance(offer, distanceBasis);
            };

            return (
              <tr key={offer.id} data-offer-id={offer.id}>
                <th scope="row" className={styles.compareProductCell}>
                  <Link href={detailHref} className={styles.compareProductLink} onNavigate={onNavigate}>
                    <span className={styles.compareThumb}>
                      <BrandMark variant="glyph" className={styles.compareThumbMark} />
                      {offer.coverPhotoId && (
                        /* eslint-disable-next-line @next/next/no-img-element -- existing immutable public photo route */
                        <img
                          src={photoUrl(offer.coverPhotoId, 'thumb')}
                          alt=""
                          loading="lazy"
                          onError={(event) => { event.currentTarget.hidden = true; }}
                        />
                      )}
                    </span>
                    <span className={styles.compareProductText}>
                      <span className={styles.compareTitle} lang={offer.product.nameLocale}>
                        {offer.product.name}
                      </span>
                      {offer.pack && <span className={styles.comparePack}>{offer.pack}</span>}
                    </span>
                  </Link>
                </th>
                <td className={styles.comparePriceCell}>
                  {offer.price && (
                    <div className={styles.comparePriceMain}>
                      <b>{formatAmount(offer.price.amount)}&nbsp;₸</b>
                      {basis && <> <span>{basis}</span></>}
                    </div>
                  )}
                  <WholesaleLine offer={offer} />
                </td>
                <td className={styles.comparePointCell}>
                  <p className={styles.comparePoint}>
                    {offer.location.name}
                    {showMarket && <span className={styles.pointMarket}> · {marketName}</span>}
                  </p>
                  {submeta && (
                    <p className={styles.compareSubmeta} title={submeta}>
                      {submeta}
                    </p>
                  )}
                </td>
                <td className={styles.compareFreshnessCell}>
                  <ConfirmationBadge offer={offer} className={styles.compareFreshness} />
                </td>
                {hasDistance && (
                  <td className={styles.compareDistanceCell}>
                    {distance !== undefined ? (
                      <span className={styles.compareDistance}>
                        <KaidaIcon name="pin" size={14} />
                        <span>{formatDistance(distance, t)}</span>
                      </span>
                    ) : (
                      <span className={styles.compareEmptyDash} aria-hidden="true">—</span>
                    )}
                  </td>
                )}
                <td className={styles.compareActionsCell}>
                  <div className={styles.compareActions}>
                    {renderHeart(offer, styles.compareActionBtn)}
                    <Link
                      href={detailHref}
                      className={styles.compareActionBtn}
                      aria-label={`${t('offer.title')}: ${offer.product.name}`}
                      onNavigate={onNavigate}
                    >
                      <KaidaIcon name="right" size={18} />
                    </Link>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
