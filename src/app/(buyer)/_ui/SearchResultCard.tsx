'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import type { Locale } from '../../../i18n/config';
import type { SearchOffer } from '../../../modules/search/contracts/search.contract';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import { buildContactActions } from '../../../modules/sellers/contact/build-contact-actions';
import { actualityText } from '../../_components/actuality-text';
import { pluralForm } from '../../../i18n/format';
import type { BuyerKey } from '../../../i18n/keys';
import { formatDistance, markBuyerOfferOpened } from './buyer-ui';
import type { DistanceBasis } from '@/modules/geo/distance-basis';
import { displayedDistance, rememberOfferDistance } from './offer-distance';
import { contactChannel, reportBuyerAction } from './buyer-action-events';
import { formatAmount } from '../../_components/format-amount';
import { priceBasisText } from '../../../modules/offers/price-unit/price-basis';
import { SearchIcon } from './SearchIcon';
import { WholesaleLine } from './WholesaleLine';
import styles from './search-results.module.css';

type Translator = ReturnType<typeof useI18n>['t'];

export function resolveConfirmationDisplay(
  offer: Pick<SearchOffer, 'actuality' | 'lastConfirmedAt'>,
  now: number | null,
  locale: Locale,
  t: Translator,
  detailed: boolean,
  compact = false,
): { text: string; ariaLabel?: string; tier: number } | null {
  const parsedMs = offer.lastConfirmedAt ? Date.parse(offer.lastConfirmedAt) : Number.NaN;
  const hasValidTimestamp = Number.isFinite(parsedMs) && now !== null;

  if (!hasValidTimestamp && !offer.actuality) {
    return null;
  }

  let shortWhen: string;
  let relativeWhen: string;
  let ariaWhen: string;
  let tier: number;

  if (hasValidTimestamp) {
    const minutes = Math.max(1, Math.floor((now - parsedMs) / 60_000));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (minutes < 60) {
      shortWhen = `${minutes} мин`;
      relativeWhen = t('actuality.agoMinutes', { count: minutes });
    } else if (hours < 24) {
      shortWhen = `${hours} ${locale === 'ru' ? 'ч' : 'сағ'}`;
      relativeWhen = t('actuality.agoHours', { count: hours });
    } else {
      const daysLabel = t(`actuality.days.${pluralForm(days)}` as BuyerKey, { count: days });
      shortWhen = daysLabel;
      relativeWhen = t('actuality.agoDays', { days: daysLabel });
    }
    ariaWhen = relativeWhen;
    tier = hours < 3 ? 1 : days === 0 ? 2 : days < 3 ? 3 : days < 7 ? 4 : 5;
  } else {
    const days = offer.actuality!.days;
    const rawDay = actualityText(days, t);
    shortWhen = rawDay;
    ariaWhen = rawDay;
    relativeWhen = days <= 1
      ? rawDay.toLocaleLowerCase(locale)
      : t('actuality.agoDays', { days: rawDay });
    tier = days === 0 ? 2 : days < 3 ? 3 : days < 7 ? 4 : 5;
  }

  const text = detailed
    ? t('actuality.confirmedDetail', { when: relativeWhen })
    : compact
      ? shortWhen
      : t('actuality.confirmedShort', { when: relativeWhen });

  return {
    text,
    ariaLabel: detailed ? undefined : t('actuality.label', { when: ariaWhen }),
    tier,
  };
}

// UI-30-01: clock icon + honest factual freshness (compact photo-corner pill on SearchResultCard with full aria-label/title,
// «Подтверждено X ч назад» on other cards, or detailed price+availability text on OfferDetails).
// Never turns an unknown date into «0 ч» and never fabricates «В наличии».
export function ConfirmationBadge({ offer, className = styles.confirmation, detailed = false, compact = false }: {
  offer: SearchOffer & { previewPendingConfirmation?: boolean };
  className?: string;
  detailed?: boolean;
  compact?: boolean;
}) {
  const { locale, t } = useI18n();
  const pending = offer.previewPendingConfirmation === true;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (pending) return;
    const update = () => setNow(Date.now());
    const first = window.setTimeout(update, 0);
    const timer = window.setInterval(update, 60_000);
    const visible = () => { if (document.visibilityState === 'visible') update(); };
    document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [pending]);
  if (pending) {
    return (
      <span className={className} style={{ background: 'var(--bg-tint)', color: 'var(--ink-2)', maxWidth: '100%', overflowWrap: 'anywhere' }}>
        {t('actuality.afterPublication')}
      </span>
    );
  }
  const resolved = resolveConfirmationDisplay(offer, now, locale, t, detailed, compact);
  if (!resolved) return null;
  return (
    <span
      className={className}
      data-tier={resolved.tier}
      aria-label={resolved.ariaLabel}
      title={compact ? resolved.ariaLabel : undefined}
    >
      <SearchIcon name="clock" />
      <span>{resolved.text}</span>
    </span>
  );
}

export function SearchResultCard({ offer, heart, distanceBasis, detailHref, onOpen }: {
  offer: SearchOffer;
  heart: React.ReactNode;
  distanceBasis?: DistanceBasis;
  detailHref?: string;
  onOpen?: () => void;
}) {
  const { t } = useI18n();
  const distance = displayedDistance(offer, distanceBasis);
  const contacts = offer.location.contacts ? buildContactActions(offer.location.contacts) : [];
  const basis = offer.price ? priceBasisText(offer.price.unit, offer.pack) : null;
  // B-MARKET-TEXT D-3 = B: a compact card names the market only (never pavilion, row, stall or landmark), and not twice
  // when the point's own name already says it.
  const marketName = offer.location.market?.marketName ?? null;
  const showMarket = marketName !== null && !offer.location.name.toLocaleLowerCase().includes(marketName.toLocaleLowerCase());
  return <article className={`linkcard ${styles.resultCard}`} aria-labelledby={`offer-${offer.id}`}>
    {heart}
    <div className={styles.cardMain}>
      <div className={styles.photo}>
        <span className="ic i-logo" aria-hidden="true" />
        {/* eslint-disable-next-line @next/next/no-img-element -- existing immutable public photo route */}
        {offer.coverPhotoId && <img src={photoUrl(offer.coverPhotoId, 'thumb')} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}
        <ConfirmationBadge offer={offer} compact />
      </div>
      <div className={styles.cardText}>
        <h3 id={`offer-${offer.id}`} lang={offer.product.nameLocale}><Link href={detailHref ?? `/offers/${offer.id}`} className="stretch" onNavigate={() => { markBuyerOfferOpened(); rememberOfferDistance(offer, distanceBasis); onOpen?.(); }}>{offer.product.name}</Link></h3>
        <div className={styles.cardPricing}>
          {offer.price && <div className={styles.price}><b className="pr">{formatAmount(offer.price.amount)} ₸</b>{basis && <> <span>{basis}</span></>}</div>}
          <WholesaleLine offer={offer} />
        </div>
        <div className={styles.cardMeta}>
          <p className={styles.point} data-testid="card-point">{offer.location.name}{showMarket && <span className={styles.pointMarket} data-testid="card-market"> · {marketName}</span>}</p>
          <p className={styles.address} data-testid="card-place" title={[offer.location.addressText, offer.seller.displayName].filter(Boolean).join(' · ')}>{offer.location.addressText}<span>{offer.location.addressText && offer.seller.displayName ? ' · ' : ''}{offer.seller.displayName}</span></p>
        </div>
      </div>
    </div>
    <div className={styles.cardFooter}>
      {contacts.map(action => <a key={action.label} className={styles.contact} href={action.href} onClick={() => reportBuyerAction(offer.id, 'search', contactChannel(action.label))}
        aria-label={action.label === 'Позвонить' ? t('offer.callSeller') : action.label === 'WhatsApp' ? t('offer.writeWhatsApp') : t('offer.writeTelegram')}
        {...(action.label === 'Позвонить' ? {} : { target: '_blank', rel: 'noopener noreferrer' })}>
        <SearchIcon name={action.label === 'Позвонить' ? 'phone' : action.label === 'WhatsApp' ? 'whatsapp' : 'telegram'} />
      </a>)}
      {offer.routeAvailable && <a className={styles.route} href={`/api/offers/${offer.id}/route`} target="_blank" rel="noopener noreferrer" onClick={() => reportBuyerAction(offer.id, 'search')} aria-label={t('offer.routeTo', { place: offer.location.name })} aria-describedby={distance === undefined ? undefined : `route-distance-${offer.id}`}>
        <SearchIcon name="route" />{distance === undefined ? t('offer.route') : <span id={`route-distance-${offer.id}`}>{formatDistance(distance, t)}</span>}
      </a>}
    </div>
  </article>;
}

export function SearchResultSkeletons() {
  return <div className={styles.offerGrid} aria-hidden="true">{[[90,45,75,60],[85,40,70,55],[92,50,65,58],[80,42,72,50]].map((widths,index)=><div key={index} className={styles.resultCard} data-testid="search-skeleton" aria-hidden="true">
    <div className={styles.cardMain}>
      <div className={styles.photo} />
      <div className={styles.skeletonText}>
        {widths.map((width,i)=><span key={i} className="sk" style={{width:`${width}%`,height:[16,22,13,13][i]}} />)}
      </div>
    </div>
    <div className={styles.cardFooter} style={{minHeight:53}}>
      {index<3 && <span className="sk" style={{width:36,height:36,borderRadius:'50%',marginLeft:4}} />}
      {index===0 && <span className="sk" style={{width:36,height:36,borderRadius:'50%',marginLeft:8}} />}
      <span className="sk" style={{width:92,height:36,borderRadius:6,marginLeft:'auto'}} />
    </div>
  </div>)}</div>;
}
