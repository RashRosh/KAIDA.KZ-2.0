import type { Locale } from '@/i18n/config';
import { pluralForm } from '@/i18n/format';
import { useI18n } from '@/i18n/I18nProvider';
import { messages } from '@/i18n/messages';
import type { BuyerSellerRating as Rating } from '@/modules/seller-rating/contracts/seller-rating.contract';
import styles from './offer.module.css';

export function formatBuyerSellerRating(locale: Locale, rating?: Rating) {
  const copy = messages[locale];
  if (rating === undefined) return copy['offer.sellerRole'];
  if (!rating.shown || rating.sharePercent === null) return copy['offer.ratingInsufficient'];

  const countText = copy[`offer.ratingCount.${pluralForm(rating.count)}`].replace('{count}', String(rating.count));
  const [beforeShare, afterShare] = copy['offer.ratingSummary'].replace('{ratings}', countText).split('{share}');
  return { beforeShare, share: `${rating.sharePercent}%`, afterShare };
}

export function BuyerSellerRating({ rating }: { rating?: Rating }) {
  const { locale } = useI18n();
  const line = formatBuyerSellerRating(locale, rating);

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
