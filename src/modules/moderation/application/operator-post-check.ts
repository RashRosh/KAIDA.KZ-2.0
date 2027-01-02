import { getDatabase, type Database } from '../../../db/client';
import { lockCards } from '../infrastructure/card-lock';
import { formatPack, packFromColumns } from '../../offers/pack/pack';
import { formatPriceUnit, priceUnitFromColumns } from '../../offers/price-unit/price-unit';
import { notifyCardRemoved, removalPushStore, resolveRemovalPushSender } from '../../reminders/application/card-removed-push';
import type { PushSender } from '../../reminders/application/run-actuality-reminders';
import {
  maskPhone,
  OperatorCardNotFoundError,
  type OperatorCardView,
  type OperatorCatalogState,
  type OperatorFeedPage,
  type OperatorFeedTab,
  type OperatorFeedRow,
  type OperatorRemovalView,
  type RemovalReason,
} from '../contracts/moderation.contract';
import {
  countFeedEvents,
  countFreeTitleCards,
  findActiveRemovals,
  findCatalogDismissals,
  findFeedMark,
  findSellerOfCard,
  insertRemoval,
  listCardOffers,
  listCardPhotoIds,
  listFeedEvents,
  listFreeTitleEvents,
  moveFeedMark,
  restoreRemoval,
  type ActiveRemoval,
  type OperatorOfferRow,
} from '../infrastructure/moderation.repository';

// operator-post-check: the post-check feed, the operator card screen, removal and return. Callers have already checked
// that the user is an operator.

export const FEED_PAGE_SIZE = 30;

function removalView(removal: ActiveRemoval | undefined): OperatorRemovalView | null {
  return removal ? { reason: removal.reason, comment: removal.comment, removedAt: removal.removedAt.toISOString() } : null;
}

function offerPrice(row: OperatorOfferRow) {
  const unit = formatPriceUnit(priceUnitFromColumns(row.price_unit_code, row.price_unit_value)) ?? '';
  if (row.price_amount !== null) return { amount: row.price_amount, unit };
  if (row.wholesale_price_amount !== null) return { amount: row.wholesale_price_amount, unit, wholesaleOnly: true as const };
  return null;
}

function packLabel(row: OperatorOfferRow) {
  return formatPack(packFromColumns(row.pack_amount, row.pack_unit));
}

// operator-free-title-catalog: a card is in the catalog when any of its offers is linked (all points share the link).
function catalogState(group: OperatorOfferRow[], dismissed: Set<string>): OperatorCatalogState {
  const linked = group.find((row) => row.product_id !== null);
  return {
    inCatalog: linked !== undefined,
    productId: linked?.product_id ?? null,
    productName: linked?.product_name ?? null,
    catalogDismissed: dismissed.has(group[0]!.card_id),
  };
}

function groupByCard(rows: OperatorOfferRow[]) {
  const map = new Map<string, OperatorOfferRow[]>();
  for (const row of rows) map.set(row.card_id, [...(map.get(row.card_id) ?? []), row]);
  return map;
}

export async function loadOperatorFeed(
  operatorUserId: string,
  query: { tab: OperatorFeedTab; offset: number },
  dependencies: { database?: Database; includeTestMode?: boolean } = {},
): Promise<OperatorFeedPage> {
  const database = dependencies.database ?? getDatabase();
  const includeTestMode = dependencies.includeTestMode === true;
  const seenUntil = await findFeedMark(database, operatorUserId);
  const window = { limit: FEED_PAGE_SIZE + 1, offset: query.offset };
  const events = query.tab === 'free_title'
    ? await listFreeTitleEvents(database, window)
    : await listFeedEvents(database, { since: query.tab === 'new' ? seenUntil : null, ...window, includeTestMode });
  const page = events.slice(0, FEED_PAGE_SIZE);
  const cardIds = page.map((event) => event.card_id);
  const offers = groupByCard(await listCardOffers(database, cardIds, includeTestMode));
  const leads = [...offers.values()].map((group) => group[0]!);
  const photos = await listCardPhotoIds(database, leads.map((lead) => lead.id));
  const removals = await findActiveRemovals(database, cardIds);
  const dismissed = await findCatalogDismissals(database, cardIds);

  const rows: OperatorFeedRow[] = page.flatMap((event) => {
    const group = offers.get(event.card_id);
    if (!group) return [];
    const lead = group[0]!;
    return [{
      eventId: `${event.change_set_id}:${event.card_id}`,
      cardId: event.card_id,
      kind: event.republished ? 'republished' : event.is_first ? 'new' : 'changed',
      at: event.confirmed_at.toISOString(),
      title: lead.title,
      packLabel: packLabel(lead),
      price: offerPrice(lead),
      pointName: lead.location_name,
      morePoints: group.length - 1,
      sellerPhone: maskPhone(lead.seller_phone),
      coverPhotoId: photos.get(lead.id)?.[0] ?? null,
      removal: removalView(removals.get(event.card_id)),
      ...(lead.test_batch_id !== null ? { isTestCard: true } : {}),
      ...catalogState(group, dismissed),
    }];
  });

  return {
    rows,
    hasMore: events.length > FEED_PAGE_SIZE,
    newCount: await countFeedEvents(database, seenUntil, includeTestMode),
    freeTitleCount: await countFreeTitleCards(database),
    seenUntil: seenUntil?.toISOString() ?? null,
  };
}

export async function markOperatorFeedSeen(operatorUserId: string, until: Date, dependencies: { database?: Database } = {}) {
  await moveFeedMark(dependencies.database ?? getDatabase(), operatorUserId, until);
}

export async function loadOperatorCard(cardId: string, dependencies: { database?: Database; includeTestMode?: boolean } = {}): Promise<OperatorCardView> {
  const database = dependencies.database ?? getDatabase();
  const group = await listCardOffers(database, [cardId], dependencies.includeTestMode === true);
  const lead = group[0];
  if (!lead) throw new OperatorCardNotFoundError();
  const photos = await listCardPhotoIds(database, [lead.id]);
  const removals = await findActiveRemovals(database, [cardId]);
  const dismissed = await findCatalogDismissals(database, [cardId]);
  return {
    cardId,
    title: lead.title,
    packLabel: packLabel(lead),
    sellerComment: lead.seller_comment,
    photoIds: photos.get(lead.id) ?? [],
    sellerPhone: maskPhone(lead.seller_phone),
    points: group.map((row) => ({
      offerId: row.id,
      name: row.location_name,
      addressText: row.location_address,
      price: offerPrice(row),
      active: row.status === 'active',
    })),
    removal: removalView(removals.get(cardId)),
    ...(lead.test_batch_id !== null ? { isTestCard: true } : {}),
    ...catalogState(group, dismissed),
  };
}

// A second tap (or a second operator) finds the card already removed and changes nothing — and notifies nobody.
// seller-removal-notify: a new removal sends a best-effort browser push to the Seller after the commit; `pushSender`
// replaces the VAPID sender in tests, `null` switches push off.
export async function removeCard(
  operatorUserId: string,
  cardId: string,
  input: { reason: RemovalReason; comment: string | null },
  dependencies: { database?: Database; pushSender?: PushSender | null; includeTestMode?: boolean } = {},
): Promise<OperatorCardView> {
  const database = dependencies.database ?? getDatabase();
  const includeTestMode = dependencies.includeTestMode === true;
  const removed = await database.transaction(async tx => {
    await lockCards(tx, [cardId]);
    const sellerId = await findSellerOfCard(tx, cardId, includeTestMode);
    if (!sellerId) throw new OperatorCardNotFoundError();
    const inserted = await insertRemoval(tx, { cardId, sellerId, reason: input.reason, comment: input.comment, operatorUserId });
    return inserted ? sellerId : null;
  });
  const card = await loadOperatorCard(cardId, { database, includeTestMode });
  if (removed && !card.isTestCard) {
    await notifyCardRemoved({ sellerId: removed, cardId, title: card.title }, {
      send: resolveRemovalPushSender(dependencies.pushSender),
      store: removalPushStore(database),
    });
  }
  return card;
}

export async function restoreCard(operatorUserId: string, cardId: string, dependencies: { database?: Database; includeTestMode?: boolean } = {}): Promise<OperatorCardView> {
  const database = dependencies.database ?? getDatabase();
  const includeTestMode = dependencies.includeTestMode === true;
  await database.transaction(async tx => {
    await lockCards(tx, [cardId]);
    if (!await findSellerOfCard(tx, cardId, includeTestMode)) throw new OperatorCardNotFoundError();
    await restoreRemoval(tx, cardId, operatorUserId);
  });
  return loadOperatorCard(cardId, { database, includeTestMode });
}
