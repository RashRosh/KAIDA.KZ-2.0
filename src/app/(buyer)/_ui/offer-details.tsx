'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { photoUrl } from '@/modules/media/contracts/photo.contract';
import type { BuyerOfferPage } from '@/modules/search/application/get-buyer-offer';
import type { CardPreviewPage } from '@/modules/seller-input/application/card-preview';
import { buildContactActions } from '@/modules/sellers/contact/build-contact-actions';
import { contactChannel, reportBuyerAction } from './buyer-action-events';
import { priceBasisText } from '@/modules/offers/price-unit/price-basis';
import { WholesaleLine } from './WholesaleLine';
import { useI18n } from '@/i18n/I18nProvider';
import { hasAnyKnownDay } from '@/modules/locations/hours/opening-hours';
import { OpeningSchedule, OpeningStatusLine } from '../../_components/OpeningHoursLine';
import { formatAmount } from '../../_components/format-amount';
import { ConfirmationBadge } from './SearchResultCard';
import { SearchIcon } from './SearchIcon';
import { KaidaMark } from './KaidaMark';
import { BuyerSellerRating } from './BuyerSellerRating';
import { MarketLocationLines } from './MarketLocationLines';
import styles from './offer.module.css';
import { formatDistance, markBuyerOfferOpened } from './buyer-ui';
import type { OfferDistance } from './offer-distance';

// D3 · B08 offer detail (new baseline), as ONE component: square gallery (or «no photo», or a photo error that keeps the
// data), name, price and the heart slot, the confirmation pill, the point card (place, seller, hours), contacts, the seller
// comment. The buyer's Offer page and the Seller's private pre-publication preview (pre-publication-buyer-preview §3.3)
// both draw it, so the preview cannot drift from the real page. `inert` draws contacts and the route as they look but
// without any action (a preview); on the buyer page the route is the page's bottom bar instead.

function GalleryPhoto({ photoId, alt }: { photoId: string; alt: string }) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  // A server-rendered photo can fail before hydration, when React's onError is not attached yet.
  useEffect(() => {
    const element = image.current;
    if (element?.complete && element.naturalWidth === 0) setFailed(true);
  }, [attempt]);
  if (failed) {
    // B08.ST05 · the photo area says so; data and actions below stay.
    return (
      <div role="alert" style={{ display: 'contents' }}>
        <KaidaMark className={styles.logo} />
        <p className={styles.frameLabel}>{t('offer.photoFailed')}</p>
        <button type="button" className={styles.secondary} onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>
          <SearchIcon name="refresh" />{t('offer.photoRetry')}
        </button>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- public, immutable photo route
    <img ref={image} key={attempt} src={`${photoUrl(photoId, 'display')}${attempt ? `?r=${attempt}` : ''}`} alt={alt} onError={() => setFailed(true)} />
  );
}

type DisplayOffer = BuyerOfferPage | CardPreviewPage['offer'];

function Gallery({ offer }: { offer: DisplayOffer }) {
  const { t } = useI18n();
  const track = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);
  const count = offer.photos.length;

  if (count === 0) {
    // UI-18-03: compact no-photo treatment so price and point appear immediately (shared with Seller preview).
    return (
      <div className={styles.noPhotoBar} role="img" aria-label={t('offer.noPhotoSeller')} data-testid="offer-no-photo">
        <KaidaMark className={styles.noPhotoLogo} />
        <p className={styles.frameLabel} aria-hidden="true">{t('offer.noPhotoSeller')}</p>
      </div>
    );
  }

  function go(to: number) {
    const element = track.current;
    if (!element) return;
    const next = Math.max(0, Math.min(count - 1, to));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollTo({ left: next * element.clientWidth, behavior: reduced ? 'auto' : 'smooth' });
    setIndex(next);
  }

  return (
    <section className={styles.gallery} aria-label={t('offer.gallery')} aria-roledescription="carousel">
      <div className={styles.frame}>
        <ul
          ref={track}
          className={styles.track}
          onScroll={(event) => {
            const element = event.currentTarget;
            setIndex(Math.round(element.scrollLeft / Math.max(1, element.clientWidth)));
          }}
        >
          {offer.photos.map((photo, position) => (
            <li key={photo.id} aria-hidden={position !== index || undefined}>
              <GalleryPhoto photoId={photo.id} alt={t('offer.photoAlt', { name: offer.product.name, position: position + 1, count })} />
            </li>
          ))}
        </ul>
        {count > 1 && (
          <>
            <button type="button" className={`${styles.photoNav} ${styles.prev}`} onClick={() => go(index - 1)} disabled={index === 0} aria-label={t('offer.prevPhoto')}><SearchIcon name="left" /></button>
            <button type="button" className={`${styles.photoNav} ${styles.next}`} onClick={() => go(index + 1)} disabled={index === count - 1} aria-label={t('offer.nextPhoto')}><SearchIcon name="right" /></button>
            <span className={styles.counter} aria-hidden="true">{index + 1} / {count}</span>
          </>
        )}
      </div>
      {count > 1 && (
        <>
          <div className={styles.dots} aria-hidden="true">
            {offer.photos.map((photo, position) => <i key={photo.id} data-on={position === index || undefined} />)}
          </div>
          <p className="vh" aria-live="polite">{t('offer.photoCounter', { position: index + 1, count })}</p>
        </>
      )}
    </section>
  );
}

function SellerComment({ offer }: { offer: DisplayOffer }) {
  const { t } = useI18n();
  const [showOriginal, setShowOriginal] = useState(false);
  const comment = offer.sellerComment;
  const translation = offer.sellerCommentTranslation;
  if (!comment) return null;
  return (
    <div className={styles.section} data-gap="4" data-testid="offer-comment">
      <span className={styles.overline}>{t('offer.fromSeller')}</span>
      {translation?.status === 'translated' ? (
        <>
          <p className={styles.comment} lang={showOriginal ? translation.originalLocale : translation.locale}>{showOriginal ? comment : translation.text}</p>
          <p className={styles.caption}>
            {showOriginal ? t('offer.originalText') : t('offer.autoTranslated')}{' · '}
            <button type="button" className={styles.inlineLink} onClick={() => setShowOriginal(!showOriginal)}>
              {showOriginal ? t('offer.showTranslation') : t('offer.showOriginal')}
            </button>
          </p>
        </>
      ) : (
        <>
          <p className={styles.comment}>{comment}</p>
          {translation?.status === 'unavailable' && <p className={styles.caption}>{t('offer.translationUnavailable')}</p>}
        </>
      )}
    </div>
  );
}

function contactName(label: 'Позвонить' | 'WhatsApp' | 'Telegram', t: ReturnType<typeof useI18n>['t']) {
  if (label === 'Telegram') return t('offer.writeTelegram');
  return label === 'Позвонить' ? t('offer.callSeller') : t('offer.writeWhatsApp');
}

export function markVisitSignal(offerId: string) {
  try { window.sessionStorage.setItem(`kaida:visit-signal:${offerId}`, '1'); } catch {}
}

export function readVisitSignal(offerId: string): boolean {
  try { return window.sessionStorage.getItem(`kaida:visit-signal:${offerId}`) === '1'; } catch { return false; }
}

// UI-30-03: honest empty contact state when point has no public verified contacts.
// `track` (buyer-action-events): only the buyer's own page reports taps; the Seller's previews never do.
function Contacts({ offer, track = false, disableVisitSignal = false }: { offer: DisplayOffer; track?: boolean; disableVisitSignal?: boolean }) {
  const { t } = useI18n();
  const actions = offer.location.contacts ? buildContactActions(offer.location.contacts) : [];
  if (actions.length === 0) {
    return (
      <div className={styles.section} data-testid="offer-no-contacts">
        <span className={styles.overline}>{t('offer.contactTitle')}</span>
        <p className={styles.caption}>{t('offer.contactsNotProvided')}</p>
      </div>
    );
  }
  return (
    <div className={styles.section}>
      <span className={styles.overline}>{t('offer.contactTitle')}</span>
      <div className={styles.contacts} aria-label={t('offer.contacts')}>
        {actions.map((action) => (
          <a
            key={action.label}
            className={styles.lineButton}
            href={action.href}
            aria-label={contactName(action.label, t)}
            onClick={() => { if (!disableVisitSignal) markVisitSignal(offer.id); if (track) reportBuyerAction(offer.id, 'offer', contactChannel(action.label)); }}
            {...(action.label !== 'Позвонить' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            <SearchIcon name={action.label === 'Позвонить' ? 'phone' : action.label === 'WhatsApp' ? 'whatsapp' : 'telegram'} size={20} />
            <span>{action.label === 'Позвонить' ? t('offer.callShort') : action.label}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

// stage 5A: the route action is honest — shown only when the route capability is available.
export function OfferRoute({ offer, className, track = false, disableVisitSignal = false }: { offer: DisplayOffer; className?: string; track?: boolean; disableVisitSignal?: boolean }) {
  const { t } = useI18n();
  if (!offer.routeAvailable) return null;
  return (
    <a className={`${styles.primary} ${className ?? ''}`} href={`/api/offers/${offer.id}/route`} target="_blank" rel="noopener noreferrer" onClick={() => { if (!disableVisitSignal) markVisitSignal(offer.id); if (track) reportBuyerAction(offer.id, 'offer'); }} aria-label={t('offer.routeTo', { place: offer.location.name })}>
      <SearchIcon name="route" />{t('offer.buildRoute')}
    </a>
  );
}

// `scheduleLabel` (seller preview only, seller-ai-text-real-parser §20): the week sits behind an explicit disclosure under
// the status line; the buyer page itself keeps the whole week visible (card-opening-hours §3.3).
export function OfferDetails({ offer, inert = false, disablePointLink = false, trackActions = false, disableVisitSignal = false, titleAction, afterTitle, footer, scheduleLabel, distance }: {
  offer: DisplayOffer;
  inert?: boolean;
  disablePointLink?: boolean;
  trackActions?: boolean;
  disableVisitSignal?: boolean;
  titleAction?: ReactNode;
  afterTitle?: ReactNode;
  footer?: ReactNode;
  scheduleLabel?: string;
  distance?: OfferDistance | null;
}) {
  const { t } = useI18n();
  const basis = offer.price ? priceBasisText(offer.price.unit, offer.pack) : null;
  const hasHours = Boolean(offer.location.openingHours?.days && hasAnyKnownDay(offer.location.openingHours));
  const showPointLink = !inert && !disablePointLink;
  // UI-30-02: if seller has exactly 1 public point, show attribution without looping to a 1-item /sellers/[id] list.
  const showSellerLink = showPointLink && (!('sellerPublicPointsCount' in offer) || offer.sellerPublicPointsCount !== 1);
  return (
    <article
      className={`${styles.tokens} ${styles.details}`}
      data-master-detail={!inert || undefined}
      aria-labelledby="offer-title"
    >
      <Gallery offer={offer} />
      <div className={styles.detailAside}>
        <div className={styles.heading}>
        <div>
          <h2 id="offer-title" lang={offer.product.nameLocale}>{offer.product.name}</h2>
          {offer.price ? (
            <>
              <div className={styles.price} data-testid="offer-price"><b>{formatAmount(offer.price.amount)} ₸</b>{basis && <>{' '}<span>{basis}</span></>}</div>
              <WholesaleLine offer={offer} size="lg" />
            </>
          ) : (
            <div data-testid="offer-price"><WholesaleLine offer={offer} size="lg" /></div>
          )}
        </div>
        {titleAction}
      </div>
      {afterTitle}
      <div className={styles.freshRow}>
        <ConfirmationBadge offer={offer} className={styles.fresh} detailed />
        {offer.actuality?.ageing && (
          <span className={styles.staleStatus} data-testid="offer-stale-status">
            {t('offer.statusCheckAvailability')}
          </span>
        )}
      </div>
      <div className={styles.card}>
        <div className={styles.kv}>
          <SearchIcon name="pin" />
          <div>
            {showPointLink ? (
              <Link
                href={`/points/${offer.location.id}`}
                className={styles.pointLink}
                data-testid="offer-point-link"
                aria-label={t('pointStorefront.openAria', { name: offer.location.name })}
                onNavigate={() => markBuyerOfferOpened()}
              >
                <span>{offer.location.name}</span>
                <SearchIcon name="right" />
              </Link>
            ) : (
              <p className={styles.label}>{offer.location.name}</p>
            )}
            <p className={styles.caption} data-testid="offer-address">{offer.location.addressText}</p>
            <MarketLocationLines market={offer.location.market} testId="offer-market-location" landmarkTestId="offer-market-landmark" />
              {distance && <p className={styles.caption} data-testid="offer-distance">{formatDistance(distance.meters, t)}{distance.basis === 'straight' ? ` · ${t('offer.distanceStraightLine')}` : ''}</p>}
          </div>
        </div>
        <div className={styles.kv}>
          <SearchIcon name="user" />
          <div>
            {showSellerLink ? (
              <Link
                href={`/sellers/${offer.seller.id}`}
                className={styles.pointLink}
                data-testid="offer-seller"
                aria-label={t('sellerPoints.openAria', { name: offer.seller.displayName })}
                onNavigate={() => markBuyerOfferOpened()}
              >
                <span>{offer.seller.displayName}</span>
                <SearchIcon name="right" />
              </Link>
            ) : (
              <p className={styles.label} data-testid="offer-seller">{offer.seller.displayName}</p>
            )}
            <BuyerSellerRating rating={offer.sellerRating} />
          </div>
        </div>
        <div className={styles.hoursGroup} data-testid="offer-hours-group">
          <div className={styles.kv} data-testid="offer-hours-status-row">
            <SearchIcon name="clock" />
            <div>
              <OpeningStatusLine hours={offer.location.openingHours} variant="offer" />
            </div>
          </div>
          {hasHours && (
            <div className={styles.kv} data-testid="offer-hours-schedule-row">
              <SearchIcon name="calendar" />
              <div>
                {scheduleLabel ? (
                  <details className={styles.scheduleDisclosure} data-testid="preview-schedule">
                    <summary className={`act ${styles.scheduleSummary}`}>{scheduleLabel}</summary>
                    <OpeningSchedule hours={offer.location.openingHours} variant="offer" />
                  </details>
                ) : <OpeningSchedule hours={offer.location.openingHours} variant="offer" />}
              </div>
            </div>
          )}
        </div>
      </div>
      <div style={{ display: 'contents', ...(inert ? { opacity: 0.55 } : {}) }} inert={inert || undefined} aria-disabled={inert || undefined} data-testid={inert ? 'offer-actions-inert' : undefined}>
        {inert ? (
          <div className={styles.section} style={{ opacity: 0.55 }}>
            <Contacts offer={offer} disableVisitSignal />
            <OfferRoute offer={offer} className={styles.inertRoute} disableVisitSignal />
          </div>
        ) : <Contacts offer={offer} track={trackActions} disableVisitSignal={disableVisitSignal} />}
      </div>
      </div>
      <div className={styles.detailMainExtra}>
        <SellerComment
          key={`${offer.sellerCommentTranslation?.status ?? 'original'}:${offer.sellerCommentTranslation?.status === 'translated' ? offer.sellerCommentTranslation.locale : ''}`}
          offer={offer}
        />
        {footer}
      </div>
    </article>
  );
}
