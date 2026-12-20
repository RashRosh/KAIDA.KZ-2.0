import type { Locale } from '../../../i18n/config';
import { resolveBuyerOfferTitle, type CatalogProductNames } from '../../catalog/projection/localized-product-name';
import type { OpeningHours } from '../../locations/hours/opening-hours';
import { projectPointPublicContacts } from '../../locations/details/point-public-contacts';
import { formatMarketLocation, type MarketLocationParts } from '../../locations/market/format-market-location';
import { formatPack, packFromColumns } from '../../offers/pack/pack';
import { formatPriceUnit, priceUnitFromColumns } from '../../offers/price-unit/price-unit';
import { formatWholesaleBatch, type Wholesale } from '../../offers/wholesale/wholesale';
import type { SearchOffer } from '../contracts/search.contract';

// The buyer's public view of ONE Offer, built from plain fields by one pure function. It is the only place where the stored
// columns become what a buyer sees (price unit label, pack text, public contacts, route capability), used by Search, the buyer
// Offer page and the Seller's private pre-publication preview (docs/slices/pre-publication-buyer-preview §3.3) — so the preview
// cannot drift from the real page. Behavior-preserving extraction from search.repository.

export type BuyerOfferFields = {
  id: string;
  // the catalog link of the card, when it has one
  productId: string | null;
  title: string;
  // B-CATNAME-LOCALE: catalog RU/KK names for productId, when linked
  catalogNames?: CatalogProductNames | null;
  packAmount: string | null;
  packUnit: string | null;
  seller: { id: string; displayName: string };
  location: { id: string; name: string; addressText: string; openingHours: OpeningHours };
  locationPhoneE164: string | null;
  locationWhatsappPhoneE164: string | null;
  // seller-tg-contact (D-1 = A): the point's Telegram snapshot, its bot-link mark and the last check of the linked account
  locationTelegramUsername?: string | null;
  locationTelegramVerifiedAt?: Date | null;
  locationTelegramCheckedAt?: Date | null;
  // B-MARKET-TEXT: the point's text place inside a market (directory names + the Seller's fields), when read
  locationMarket?: MarketLocationParts | null;
  // the verified phone numbers of the Seller: only a verified number becomes a public contact
  verifiedPhones: Set<string> | undefined;
  priceAmount: string | null;
  priceUnitCode: string | null;
  priceUnitValue: string | null;
  // wholesale-price: the card's wholesale line, if any
  wholesale: Wholesale | null;
  sellerComment: string | null;
  coverPhotoId: string | null;
  locationLatitude: number | null;
  locationLongitude: number | null;
};

export function projectBuyerOffer(fields: BuyerOfferFields, locale: Locale): { offer: SearchOffer; locationGeo: { latitude: number; longitude: number } | null } {
  const locationGeo = fields.locationLatitude === null || fields.locationLongitude === null
    ? null
    : { latitude: fields.locationLatitude, longitude: fields.locationLongitude };
  const market = formatMarketLocation(fields.locationMarket, locale);
  const pack = formatPack(packFromColumns(fields.packAmount, fields.packUnit), locale);
  const unit = formatPriceUnit(priceUnitFromColumns(fields.priceUnitCode, fields.priceUnitValue), locale);
  const resolvedTitle = resolveBuyerOfferTitle(
    { title: fields.title, productId: fields.productId, catalogNames: fields.catalogNames },
    locale,
  );
  const offer: SearchOffer = {
    id: fields.id,
    // B-CATNAME-LOCALE: catalog-linked cards display in the buyer's locale; unlinked cards keep the Seller's wording.
    product: {
      id: fields.productId,
      name: resolvedTitle.name,
      ...(resolvedTitle.nameLocale ? { nameLocale: resolvedTitle.nameLocale } : {}),
    },
    ...(pack === null ? {} : { pack }),
    seller: fields.seller,
    location: {
      ...fields.location,
      ...projectPointPublicContacts({ phoneE164: fields.locationPhoneE164, whatsappPhoneE164: fields.locationWhatsappPhoneE164, telegramUsername: fields.locationTelegramUsername, telegramVerifiedAt: fields.locationTelegramVerifiedAt, telegramCheckedAt: fields.locationTelegramCheckedAt }, fields.verifiedPhones),
      ...(market ? { market } : {}),
    },
    price: fields.priceAmount === null ? null : { amount: fields.priceAmount, currency: 'KZT', unit },
    ...(fields.wholesale === null ? {} : {
      wholesale: {
        amount: fields.wholesale.amount,
        currency: 'KZT' as const,
        ...(fields.priceAmount === null ? { unit } : {}),
        batch: formatWholesaleBatch(fields.wholesale, unit, locale),
      },
    }),
    sellerComment: fields.sellerComment,
    // stage 5A: public route capability, derived from the existing route prerequisite (complete Location coordinates);
    // the coordinates themselves never enter the public payload.
    routeAvailable: locationGeo !== null,
    ...(fields.coverPhotoId ? { coverPhotoId: fields.coverPhotoId } : {}),
  };
  return { offer, locationGeo };
}
