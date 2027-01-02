import { z } from 'zod';
import { openingHoursSchema } from '../../locations/hours/opening-hours';
import { pointPublicContactsSchema } from '../../locations/details/point-public-contacts';
import { distanceBasisSchema } from '../../geo/distance-basis';

export const searchQuerySchema = z.string().trim().min(1, 'Введите название товара.');

// Stage 6 Rev 3 (slice contract §3.2/§3.5): the buyer chooses an explicit sort criterion and its direction; the selected
// criterion is the primary ordering — there is no weighted score behind it. `distance` needs the buyer coordinates.
// S15B-3: the canonical Product identity of a search by a selected catalog Product (`product_id` / `productId`).
export const searchProductIdSchema = z.uuid();

// S15C / D0: the optional marker of an intentional buyer search (an internal search event is recorded for it); never part of the
// response. A request without it records nothing.
export const searchIntentSchema = z.enum(['submit', 'suggestion', 'chip']);
export type SearchIntent = z.infer<typeof searchIntentSchema>;

// S15B-4b: `relevance` («По соответствию») is the default order of a Search with no sort; it has no direction.
export const searchSortModeSchema = z.enum(['relevance', 'actuality', 'distance', 'price']);
export const searchSortDirectionSchema = z.enum(['asc', 'desc']);

export type SearchSortMode = z.infer<typeof searchSortModeSchema>;
export type SearchSortDirection = z.infer<typeof searchSortDirectionSchema>;

// The natural direction of every criterion: fresher first, cheaper first, nearer first. `relevance` has no direction of its
// own (best matches first): its `desc` is an internal placeholder that is never sent, stored or shown.
export const NATURAL_SORT_DIRECTION: Record<SearchSortMode, SearchSortDirection> = {
  relevance: 'desc',
  actuality: 'desc',
  price: 'asc',
  distance: 'asc',
};

export function resolveSortDirection(sort: SearchSortMode, direction: SearchSortDirection | undefined): SearchSortDirection {
  return direction ?? NATURAL_SORT_DIRECTION[sort];
}

// S15B-4b: no `sort` and no `direction` → relevance; `direction` alone keeps its legacy meaning (actuality in that
// direction); an explicit `relevance` has no direction, so combining them is not a valid request.
export function resolveSearchOrder(
  sort: SearchSortMode | undefined,
  direction: SearchSortDirection | undefined,
): { sort: SearchSortMode; direction: SearchSortDirection } | null {
  if (sort === 'relevance') return direction === undefined ? { sort, direction: NATURAL_SORT_DIRECTION.relevance } : null;
  if (sort === undefined) {
    return direction === undefined
      ? { sort: 'relevance', direction: NATURAL_SORT_DIRECTION.relevance }
      : { sort: 'actuality', direction };
  }
  return { sort, direction: resolveSortDirection(sort, direction) };
}

// The order fields of a request: a relevance Search carries no direction.
export function orderRequestFields(sort: SearchSortMode, direction: SearchSortDirection): { sort: SearchSortMode; direction?: SearchSortDirection } {
  return sort === 'relevance' ? { sort } : { sort, direction };
}

export const searchOfferSchema = z.object({
  id: z.uuid(),
  // name is the Seller's own title; id is the catalog link when the card has one (seller-showcase-editor).
  product: z.object({
    id: z.uuid().nullable(),
    name: z.string(),
    nameLocale: z.enum(['ru', 'kk']).optional(),
  }),
  // Weight or volume of one package or piece, shown after the name: «Курага · 500 г».
  pack: z.string().optional(),
  seller: z.object({
    id: z.uuid(),
    displayName: z.string(),
  }),
  // point-contacts-hours: contacts belong to the point and are public only when verified; hours are always present.
  location: z.object({
    id: z.uuid(),
    name: z.string(),
    addressText: z.string(),
    contacts: pointPublicContactsSchema.optional(),
    openingHours: openingHoursSchema,
    // B-MARKET-TEXT: the Seller's text place inside a market, already in the buyer's locale; present only when set.
    // D-3 = B: a compact result card reads marketName only; detail screens read summaryLine and landmarkLine.
    market: z.object({
      marketName: z.string().nullable(),
      summaryLine: z.string().nullable(),
      landmarkLine: z.string().nullable(),
    }).optional(),
  }),
  price: z.object({
    amount: z.string().regex(/^\d+(?:\.\d+)?$/),
    currency: z.literal('KZT'),
    unit: z.string().nullable(),
  }).nullable(),
  // wholesale-price / wholesale-only: present when the card has a wholesale line; batch is the ready text of the
  // minimum batch («от 1 ящика (≈ 10 кг)» or «от 1 мешка»). For wholesale-only offers (price === null), unit carries
  // the localized price unit label.
  wholesale: z.object({
    amount: z.string().regex(/^\d+(?:\.\d+)?$/),
    currency: z.literal('KZT'),
    unit: z.string().nullable().optional(),
    batch: z.string(),
  }).optional(),
  sellerComment: z.string().nullable(),
  // stage 5A: public route capability — tells the client whether the current route capability is available for this
  // Offer (in the current implementation derived from the existing route prerequisite: complete Location
  // coordinates). Raw coordinates are not part of the public DTO.
  routeAvailable: z.boolean(),
  // Present only when the Offer has photos; the thumbnail URL is built from it.
  coverPhotoId: z.uuid().optional(),
  // offer-actuality: whole days since the Seller's last confirmation (badge «Сегодня» … «6 дней») and the tier.
  actuality: z.object({ days: z.number().int().min(0), ageing: z.boolean() }).optional(),
  // Public confirmation timestamp, already exposed on BuyerOffer; optional for older clients/fixtures.
  lastConfirmedAt: z.iso.datetime().optional(),
  // stage #5: derived whole-meter distance, present only on geo-known Offers of a request that carried the buyer
  // location (any sort mode); raw Buyer/Seller coordinates never appear in the public DTO.
  distanceMeters: z.number().int().nonnegative().optional(),
  roadDistanceMeters: z.number().int().nonnegative().optional(),
  // Present only while the translator is enabled and the comment is not already in the interface locale.
  sellerCommentTranslation: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('translated'),
      text: z.string(),
      locale: z.enum(['ru', 'kk']),
      originalLocale: z.enum(['ru', 'kk']).optional(),
    }),
    z.object({ status: z.literal('unavailable') }),
  ]).optional(),
}).refine((offer) => offer.price !== null || offer.wholesale !== undefined, 'Offer must have retail or wholesale price');

export const searchResponseSchema = z.object({
  query: z.string(),
  // S15B-2: the catalog Product the query resolved to (exact canonical / localized name / alias), else null.
  resolvedProduct: z.object({ id: z.uuid(), name: z.string() }).nullable().optional(),
  offers: z.array(searchOfferSchema),
  distanceBasis: distanceBasisSchema.optional(),
  // search-typo-suggestions: present only when the original text found nothing and its confident correction was searched
  // instead (`from` is what the buyer typed, `to` the corrected text the Offers belong to); only with the `correct` flag.
  correction: z.object({ from: z.string(), to: z.string() }).optional(),
  // UI-26-03: explicit non-silent suggestion when 0 results were returned and a confident fuzzy match has active offers.
  suggestion: z.object({
    query: z.string(),
    productId: z.uuid().optional(),
  }).optional(),
  testMode: z.boolean().optional(),
});

export const searchExampleSchema = z.object({
  label: z.string(),
  query: z.string(),
  productId: z.uuid().optional(),
  nameLocale: z.enum(['ru', 'kk']).optional(),
});

export const searchExamplesResponseSchema = z.object({
  examples: z.array(searchExampleSchema),
});

export type SearchExample = z.infer<typeof searchExampleSchema>;
export type SearchExamplesResponse = z.infer<typeof searchExamplesResponseSchema>;
export type SearchOffer = z.infer<typeof searchOfferSchema>;
export type SearchResponse = z.infer<typeof searchResponseSchema>;
