import type { SearchOffer } from '../../../modules/search/contracts/search.contract';
import styles from './offer.module.css';

// B-MARKET-TEXT §3.4: the Seller's text place inside a market on a detail screen (B08 and its seller previews,
// /points/[id], /sellers/[id]) — the summary and, on a line of its own, the landmark. Plain secondary text: it is the
// Seller's description, never a verified place on a market scheme. Nothing at all for an ordinary point.
export function MarketLocationLines({ market, testId, landmarkTestId }: { market: SearchOffer['location']['market']; testId: string; landmarkTestId: string }) {
  if (!market) return null;
  return (
    <>
      {market.summaryLine && <p className={styles.marketLine} data-testid={testId}>{market.summaryLine}</p>}
      {market.landmarkLine && <p className={styles.marketLine} data-testid={landmarkTestId}>{market.landmarkLine}</p>}
    </>
  );
}
