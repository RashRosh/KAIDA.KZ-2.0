import { asc, eq } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { locations } from '../../locations/db/locations.table';
import { offers } from '../../offers/db/offers.table';
import { formatPriceUnit, priceUnitFromColumns } from '../../offers/price-unit/price-unit';
import { formatPack, packFromColumns } from '../../offers/pack/pack';
import { offerCoverPhotoIdSelection } from '../../offers/infrastructure/offer-cover-photo.projection';
import { buyerGeoVisibleOffersPredicate } from '../../offers/visibility/buyer-offer-visibility';
import { offerCommentTranslations } from '../../offers/db/offer-comment-translations.table';
import {
  currentCommentTranslationJoin,
  currentCommentTranslationSelection,
  projectBuyerCommentTranslation,
} from '../../offers/translation/buyer-comment-translation.projection';
import { isSellerCommentTranslationEnabled } from '../../offers/translation/seller-comment-translation.config';
import { findCatalogProductNamesByIds } from '../../catalog/infrastructure/products.repository';
import { resolveBuyerOfferTitle } from '../../catalog/projection/localized-product-name';
import { findVerifiedPhonesBySellers } from '../../locations/details/point-details.repository';
import { projectPointPublicContacts } from '../../locations/details/point-public-contacts';
import { sellers } from '../../sellers/db/sellers.table';
import type { SearchOffer } from '../../search/contracts/search.contract';
import type { NearbyDiscoveryCandidate } from '../ranking/nearby-discovery';
import { offerWholesaleSelection } from '../../offers/wholesale/wholesale-selection';
import { formatWholesaleBatch, wholesaleFromColumns } from '../../offers/wholesale/wholesale';

// Read-only Discovery projection. Owning modules keep lifecycle, buyer-visibility, geo and contact semantics.
export async function findVisibleDiscoveryCandidates(
  db: Database,
  cutoff: Date,
  locale: 'ru' | 'kk' = 'ru',
  commentTranslationEnabled: boolean = isSellerCommentTranslationEnabled(),
): Promise<NearbyDiscoveryCandidate[]> {
  const rows = await db.select({
    id: offers.id,
    productId: offers.productId,
    title: offers.title,
    packAmount: offers.packAmount,
    packUnit: offers.packUnit,
    seller: { id: sellers.id, displayName: sellers.displayName },
    location: { id: locations.id, name: locations.name, addressText: locations.addressText, openingHours: locations.openingHours },
    locationPhoneE164: locations.phoneE164,
    locationWhatsappPhoneE164: locations.whatsappPhoneE164,
    locationTelegramUsername: locations.telegramUsername,
    priceAmount: offers.priceAmount,
    priceCurrency: offers.priceCurrency,
    priceUnitCode: offers.priceUnitCode,
    priceUnitValue: offers.priceUnitValue,
    ...offerWholesaleSelection,
    sellerComment: offers.sellerComment,
    coverPhotoId: offerCoverPhotoIdSelection,
    ...currentCommentTranslationSelection,
    lastConfirmedAt: offers.lastConfirmedAt,
    locationLatitude: locations.latitude,
    locationLongitude: locations.longitude,
  }).from(offers)
    .innerJoin(sellers, eq(sellers.id, offers.sellerId))
    .innerJoin(locations, eq(locations.id, offers.locationId))
    .leftJoin(offerCommentTranslations, currentCommentTranslationJoin(locale))
    .where(buyerGeoVisibleOffersPredicate(cutoff))
    .orderBy(asc(offers.id));

  const [verifiedBySeller, catalogNamesByProduct] = await Promise.all([
    findVerifiedPhonesBySellers(db, [...new Set(rows.map((row) => row.seller.id))]),
    findCatalogProductNamesByIds(db, rows.map((row) => row.productId).filter((id): id is string => id !== null)),
  ]);

  return rows.map(({
    priceAmount,
    priceCurrency,
    priceUnitCode,
    priceUnitValue,
    locationPhoneE164,
    locationWhatsappPhoneE164,
    locationTelegramUsername,
    lastConfirmedAt,
    locationLatitude,
    locationLongitude,
    productId,
    title,
    packAmount,
    packUnit,
    commentTranslationStatus,
    commentTranslationText,
    commentTranslationSourceLanguage,
    coverPhotoId,
    wholesalePriceAmount,
    wholesaleBatchCount,
    wholesaleContainer,
    wholesaleContainerText,
    wholesalePerContainer,
    ...rest
  }) => {
    const wholesale = wholesaleFromColumns({ wholesalePriceAmount, wholesaleBatchCount, wholesaleContainer, wholesaleContainerText, wholesalePerContainer });
    if (priceAmount !== null ? priceCurrency !== 'KZT' : (priceCurrency !== null || wholesale === null)) {
      throw new Error('Buyer-visible Offer has invalid price');
    }
    const pack = formatPack(packFromColumns(packAmount, packUnit), locale);
    const unit = formatPriceUnit(priceUnitFromColumns(priceUnitCode, priceUnitValue), locale);

    const resolvedTitle = resolveBuyerOfferTitle(
      { title, productId, catalogNames: productId ? catalogNamesByProduct.get(productId) ?? null : null },
      locale,
    );
    const offer: SearchOffer = {
      ...rest,
      // B-CATNAME-LOCALE: catalog-linked cards display in the buyer's locale; unlinked cards keep the Seller's wording.
      product: {
        id: productId,
        name: resolvedTitle.name,
        ...(resolvedTitle.nameLocale ? { nameLocale: resolvedTitle.nameLocale } : {}),
      },
      ...(pack === null ? {} : { pack }),
      location: {
        ...rest.location,
        ...projectPointPublicContacts({ phoneE164: locationPhoneE164, whatsappPhoneE164: locationWhatsappPhoneE164, telegramUsername: locationTelegramUsername }, verifiedBySeller.get(rest.seller.id)),
      },
      price: priceAmount === null ? null : { amount: priceAmount, currency: 'KZT', unit },
      // wholesale-price / wholesale-only: the same line as in Search
      ...(wholesale === null ? {} : {
        wholesale: {
          amount: wholesale.amount,
          currency: 'KZT' as const,
          ...(priceAmount === null ? { unit } : {}),
          batch: formatWholesaleBatch(wholesale, unit, locale),
        },
      }),
      // Nearby requires complete Location coordinates (geo overlay), so the route capability is always available here.
      routeAvailable: true,
      ...(coverPhotoId ? { coverPhotoId } : {}),
    };
    const sellerCommentTranslation = projectBuyerCommentTranslation({
      enabled: commentTranslationEnabled,
      locale,
      sellerComment: rest.sellerComment,
      status: commentTranslationStatus,
      translatedText: commentTranslationText,
      detectedSourceLanguage: commentTranslationSourceLanguage,
    });
    if (sellerCommentTranslation) offer.sellerCommentTranslation = sellerCommentTranslation;

    const locationGeo = locationLatitude === null || locationLongitude === null
      ? null
      : { latitude: locationLatitude, longitude: locationLongitude };

    return { offer, lastConfirmedAt, locationGeo };
  });
}
