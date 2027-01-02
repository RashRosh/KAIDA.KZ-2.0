'use client';

import Link from 'next/link';
import { useState, Fragment, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { BuyerPointStorefront } from '@/modules/search/application/get-buyer-point-storefront';
import { photoUrl } from '@/modules/media/contracts/photo.contract';
import { buildContactActions } from '@/modules/sellers/contact/build-contact-actions';
import { hasAnyKnownDay } from '@/modules/locations/hours/opening-hours';
import { priceBasisText } from '@/modules/offers/price-unit/price-basis';
import { useI18n } from '@/i18n/I18nProvider';
import { formatAmount } from '../../../_components/format-amount';
import { OpeningSchedule, OpeningStatusLine } from '../../../_components/OpeningHoursLine';
import { BuyerScreen, cameFromList, markBuyerOfferOpened } from '../../_ui/buyer-ui';
import { ConfirmationBadge } from '../../_ui/SearchResultCard';
import { SearchIcon } from '../../_ui/SearchIcon';
import { KaidaMark } from '../../_ui/KaidaMark';
import { ShareButton } from '../../_ui/ShareButton';
import { BuyerSellerRating } from '../../_ui/BuyerSellerRating';
import { WholesaleLine } from '../../_ui/WholesaleLine';
import { MarketLocationLines } from '../../_ui/MarketLocationLines';
import { useFavourites } from '../../_ui/use-favourites';
import offerStyles from '../../_ui/offer.module.css';
import styles from './point-storefront.module.css';

function PointTop({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <header className={`${offerStyles.tokens} ${offerStyles.top}`}>
      <Link
        href="/"
        className={offerStyles.iconButton}
        aria-label={t('offer.back')}
        data-testid="point-storefront-back"
        onClick={(event) => {
          if (window.history.length > 1 && (cameFromList() || document.referrer.startsWith(window.location.origin))) {
            event.preventDefault();
            router.back();
          }
        }}
      >
        <SearchIcon name="left" />
      </Link>
      <h1>{t('pointStorefront.title')}</h1>
      {children}
    </header>
  );
}

function UnavailablePointArt() {
  return (
    <svg viewBox="0 0 160 120" aria-hidden="true">
      <rect x="28" y="22" width="104" height="80" rx="14" fill="var(--bg-tint)" stroke="var(--ctrl-border)" strokeWidth="2" />
      <path d="M80 42c-9 0-16 7-16 16 0 11 16 26 16 26s16-15 16-26c0-9-7-16-16-16z" fill="var(--bg-sheet)" stroke="var(--ctrl-border-visible)" strokeWidth="2" />
      <circle cx="80" cy="58" r="5" fill="var(--ctrl-border)" />
      <circle cx="118" cy="88" r="16" fill="var(--bg-sheet)" stroke="var(--ctrl-border-visible)" strokeWidth="2" />
      <path d="M111 88h14" stroke="var(--ctrl-border-visible)" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function BuyerPointStorefrontView({ storefront }: { storefront: BuyerPointStorefront }) {
  const { t } = useI18n();
  const favourites = useFavourites(null);
  const [favouriteTargetId, setFavouriteTargetId] = useState<string | null>(null);
  const contacts = storefront.location.contacts ? buildContactActions(storefront.location.contacts) : [];
  const hasHours = Boolean(storefront.location.openingHours?.days && hasAnyKnownDay(storefront.location.openingHours));

  return (
    <BuyerScreen
      section="search"
      className={offerStyles.screen}
      nav={false}
      top={
        <PointTop>
          <ShareButton path={`/points/${storefront.location.id}`} title={storefront.location.name} />
        </PointTop>
      }
      overlay={favourites.modal}
    >
      <main className={`body np ${offerStyles.body}`}>
        <div className={`${offerStyles.tokens} ${styles.wrap}`}>
          <section className={offerStyles.card} aria-labelledby="point-storefront-name" data-testid="point-storefront-card">
            <div className={offerStyles.kv}>
              <SearchIcon name="pin" />
              <div>
                <h2 id="point-storefront-name" className={styles.pointTitle} data-testid="point-storefront-name">
                  {/* PO 2026-12-09: «Павильон 14 · Зелёный базар» wraps between the parts, never inside the market name. */}
                  {storefront.location.name.split(' · ').map((part, index, parts) => (
                    <Fragment key={index}>
                      {index > 0 && ' '}
                      <span className={styles.titlePart}>{index < parts.length - 1 ? `${part} ·` : part}</span>
                    </Fragment>
                  ))}
                </h2>
                <p className={offerStyles.caption} data-testid="point-storefront-address">
                  {storefront.location.addressText}
                </p>
                <MarketLocationLines market={storefront.location.market} testId="point-storefront-market" landmarkTestId="point-storefront-market-landmark" />
              </div>
            </div>
            <div className={offerStyles.kv}>
              <SearchIcon name="user" />
              <div>
                {storefront.sellerPublicPointsCount !== 1 ? (
                  <Link
                    href={`/sellers/${storefront.seller.id}`}
                    className={offerStyles.pointLink}
                    data-testid="point-storefront-seller"
                    aria-label={t('sellerPoints.openAria', { name: storefront.seller.displayName })}
                    onNavigate={() => markBuyerOfferOpened()}
                  >
                    <span>{storefront.seller.displayName}</span>
                    <SearchIcon name="right" />
                  </Link>
                ) : (
                  <p className={offerStyles.label} data-testid="point-storefront-seller">
                    {storefront.seller.displayName}
                  </p>
                )}
                <BuyerSellerRating rating={storefront.sellerRating} />
              </div>
            </div>
            <div className={offerStyles.hoursGroup} data-testid="point-storefront-hours">
              <div className={offerStyles.kv}>
                <SearchIcon name="clock" />
                <div>
                  <OpeningStatusLine hours={storefront.location.openingHours} variant="offer" />
                </div>
              </div>
              {hasHours && (
                <div className={offerStyles.kv}>
                  <SearchIcon name="calendar" />
                  <div className={styles.schedule}>
                    <OpeningSchedule hours={storefront.location.openingHours} variant="offer" />
                  </div>
                </div>
              )}
            </div>
            {contacts.length > 0 ? (
              <div className={offerStyles.section} data-testid="point-storefront-contacts">
                <span className={offerStyles.overline}>{t('offer.contactTitle')}</span>
                <div className={offerStyles.contacts}>
                  {contacts.map((action) => (
                    <a
                      key={action.label}
                      className={offerStyles.lineButton}
                      href={action.href}
                      aria-label={
                        action.label === 'Позвонить'
                          ? t('offer.callSeller')
                          : action.label === 'WhatsApp'
                            ? t('offer.writeWhatsApp')
                            : t('offer.writeTelegram')
                      }
                      {...(action.label === 'Позвонить' ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                    >
                      <SearchIcon
                        name={
                          action.label === 'Позвонить'
                            ? 'phone'
                            : action.label === 'WhatsApp'
                              ? 'whatsapp'
                              : 'telegram'
                        }
                        size={20}
                      />
                      <span>{action.label === 'Позвонить' ? t('offer.callShort') : action.label}</span>
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <div className={offerStyles.section} data-testid="point-storefront-no-contacts">
                <span className={offerStyles.overline}>{t('offer.contactTitle')}</span>
                <p className={offerStyles.caption}>{t('offer.contactsNotProvided')}</p>
              </div>
            )}
          </section>

          <section className={offerStyles.section} aria-labelledby="point-offers-title">
            <h3 id="point-offers-title" className={styles.sectionHeading} data-testid="point-storefront-count">
              {t('pointStorefront.offersTitle', { count: storefront.offers.length })}
            </h3>
            <ul className={styles.list} data-testid="point-storefront-offers">
              {storefront.offers.map((offer) => {
                const basis = offer.price ? priceBasisText(offer.price.unit, offer.pack) : null;
                const active = favourites.state.kind === 'ready'
                  && favourites.state.favourites.some((f) => f.offerId === offer.id && f.locationId === offer.location.id);
                return (
                  <li key={offer.id}>
                    <article
                      className={`linkcard ${styles.offerCard}`}
                      aria-labelledby={`point-offer-${offer.id}`}
                      data-testid="point-storefront-offer"
                    >
                      <div className={styles.photo}>
                        <KaidaMark className={styles.photoLogo} />
                        {offer.coverPhotoId && (
                          /* eslint-disable-next-line @next/next/no-img-element -- existing immutable public photo route */
                          <img
                            src={photoUrl(offer.coverPhotoId, 'thumb')}
                            alt=""
                            loading="lazy"
                            onError={(event) => { event.currentTarget.hidden = true; }}
                          />
                        )}
                      </div>
                      <div className={styles.cardText}>
                        <div className={styles.cardHeader}>
                          <h4 id={`point-offer-${offer.id}`} lang={offer.product.nameLocale}>
                            <Link
                              href={`/offers/${offer.id}`}
                              className="stretch"
                              onNavigate={() => markBuyerOfferOpened()}
                            >
                              {offer.product.name}
                            </Link>
                          </h4>
                          <button
                            type="button"
                            className={styles.cardHeart}
                            data-testid="favourite-heart"
                            aria-label={active ? t('fav.remove') : t('fav.save')}
                            aria-pressed={active}
                            aria-busy={favourites.pendingId === offer.id || undefined}
                            data-error={(favourites.error && favouriteTargetId === offer.id) || undefined}
                            disabled={!favourites.available || favourites.pendingId !== null}
                            onClick={(event) => {
                              event.stopPropagation();
                              setFavouriteTargetId(offer.id);
                              favourites.toggleOffer(event, { offerId: offer.id, locationId: offer.location.id });
                            }}
                          >
                            <SearchIcon name="heart" filled={active} />
                          </button>
                        </div>
                        {offer.price && (
                          <div className={styles.price}>
                            <b>{formatAmount(offer.price.amount)} ₸</b>
                            {basis && <> <span>{basis}</span></>}
                          </div>
                        )}
                        <WholesaleLine offer={offer} />
                        <ConfirmationBadge offer={offer} className={styles.confirmation} />
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </main>
      {storefront.routeAvailable && storefront.routeOfferId && (
        <div className={`${offerStyles.tokens} ${offerStyles.sticky}`}>
          <a
            className={offerStyles.primary}
            href={`/api/offers/${storefront.routeOfferId}/route`}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="point-storefront-route"
          >
            <SearchIcon name="route" />
            {t('offer.buildRoute')}
          </a>
        </div>
      )}
    </BuyerScreen>
  );
}

export function PointStorefrontUnavailable({ failed }: { failed: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <BuyerScreen section="search" className={offerStyles.screen} nav={false} top={<PointTop />}>
      <main className={`body np ${offerStyles.body}`}>
        {failed ? (
          <div className={`${offerStyles.tokens} ${offerStyles.state}`}>
            <div className={offerStyles.errorNotice} role="alert" data-testid="point-storefront-error">
              <div>
                <SearchIcon name="alert" />
                <p><strong>{t('pointStorefront.loadFailedTitle')}</strong> {t('pointStorefront.loadFailedText')}</p>
              </div>
              <button type="button" className={offerStyles.secondary} onClick={() => router.refresh()}>
                <SearchIcon name="refresh" />
                {t('cabinet.retry')}
              </button>
            </div>
            <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <span className={offerStyles.skeleton} style={{ height: 140 }} />
              <span className={offerStyles.skeleton} style={{ height: 96 }} />
              <span className={offerStyles.skeleton} style={{ height: 96 }} />
            </div>
          </div>
        ) : (
          <div
            className={`${offerStyles.tokens} ${offerStyles.state}`}
            aria-labelledby="point-unavailable-title"
            data-testid="point-storefront-unavailable"
          >
            <div className={offerStyles.empty}>
              <UnavailablePointArt />
              <h2 id="point-unavailable-title">{t('pointStorefront.unavailableTitle')}</h2>
              <p>{t('pointStorefront.unavailableText')}</p>
            </div>
            <Link href="/" className={offerStyles.primary}>{t('pointStorefront.toSearch')}</Link>
          </div>
        )}
      </main>
    </BuyerScreen>
  );
}
