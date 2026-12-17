import { pluralForm } from '@/i18n/format';
import { useI18n, type Translate } from '@/i18n/I18nProvider';
import type { BuyerKey } from '@/i18n/keys';
import type { BuyerSellerRating as Rating } from '@/modules/seller-rating/contracts/seller-rating.contract';
import styles from './offer.module.css';

// O-PERF-I18N: reads the texts through the buyer dictionary of the page (no direct import of the whole dictionary).
export function formatBuyerSellerRating(t: Translate<BuyerKey>, rating?: Rating) {
  if (rating === undefined) return t('offer.sellerRole');
  if (!rating.shown || rating.sharePercent === null) return t('offer.ratingInsufficient');

  const countText = t(`offer.ratingCount.${pluralForm(rating.count)}`, { count: rating.count });
  const [beforeShare, afterShare] = t('offer.ratingSummary', { ratings: countText }).split('{share}');
  return { beforeShare, share: `${rating.sharePercent}%`, afterShare };
}

export function BuyerSellerRating({ rating }: { rating?: Rating }) {
  const { t } = useI18n();
  const line = formatBuyerSellerRating(t, rating);

  if (typeof line === 'string') {
    return <p className={styles.caption} data-testid={rating === undefined ? undefined : 'buyer-seller-rating'}>{line}</p>;
  }

  const sep = line.afterShare.indexOf(' · ');
  const afterShare = sep === -1 ? line.afterShare : line.afterShare.slice(0, sep);
  const countPart = sep === -1 ? null : line.afterShare.slice(sep + 1);

  return (
    <p className={styles.ratingLine} data-testid="buyer-seller-rating">
      {line.beforeShare}<strong className={styles.ratingShare}>{line.share}</strong>{afterShare}
      {countPart && <>{' '}<span className={styles.ratingCount}>{countPart}</span></>}
    </p>
  );
}
