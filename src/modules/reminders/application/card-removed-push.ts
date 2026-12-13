import type { Database } from '../../../db/client';
import { readPushConfig } from '../config/reminders.config';
import { createWebPushSender } from '../infrastructure/web-push-sender';
import { deleteSubscription, findSellerOwnerUserId, listSubscriptions } from '../infrastructure/reminders.repository';
import type { PushSender, PushTarget } from './run-actuality-reminders';

// seller-removal-notify: after an operator removes a card, one browser push to every device of the Seller's login.
// Best effort (PROJECT_RULES §10.1): no keys, no login, no device or a failing push service never fails the removal.

export type RemovalPushCard = { sellerId: string; cardId: string; title: string };

export type RemovalPushStore = {
  findOwnerUserId: (sellerId: string) => Promise<string | null>;
  listSubscriptions: (userId: string) => Promise<PushTarget[]>;
  deleteSubscription: (endpoint: string) => Promise<void>;
};

export function removalPushPayload(card: Pick<RemovalPushCard, 'cardId' | 'title'>): string {
  return JSON.stringify({
    title: 'Карточка снята оператором',
    body: `«${card.title}» скрыта от покупателей. Откройте, чтобы исправить и вернуть на витрину.`,
    url: `/seller?card=${card.cardId}`,
    tag: `kaida-removal-${card.cardId}`,
  });
}

// An injected sender (tests) wins; `null` switches push off; otherwise the VAPID keys decide.
export function resolveRemovalPushSender(
  injected: PushSender | null | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): PushSender | null {
  if (injected !== undefined) return injected;
  const config = readPushConfig(env);
  if (!config) return null;
  try {
    return createWebPushSender(config);
  } catch {
    // Malformed keys switch push off instead of failing the removal.
    return null;
  }
}

export function removalPushStore(database: Database): RemovalPushStore {
  return {
    findOwnerUserId: (sellerId) => findSellerOwnerUserId(database, sellerId),
    listSubscriptions: (userId) => listSubscriptions(database, userId),
    deleteSubscription: (endpoint) => deleteSubscription(database, endpoint),
  };
}

// Returns how many devices accepted the notification; never throws.
export async function notifyCardRemoved(
  card: RemovalPushCard,
  dependencies: { send: PushSender | null; store: RemovalPushStore },
): Promise<number> {
  const { send, store } = dependencies;
  if (!send) return 0;
  try {
    const ownerUserId = await store.findOwnerUserId(card.sellerId);
    if (!ownerUserId) return 0;
    const targets = await store.listSubscriptions(ownerUserId);
    const payload = removalPushPayload(card);
    let delivered = 0;
    for (const target of targets) {
      try {
        const result = await send(target, payload);
        if (result === 'ok') delivered += 1;
        if (result === 'gone') await store.deleteSubscription(target.endpoint);
      } catch {
        // One failing device does not stop the others.
      }
    }
    return delivered;
  } catch {
    // Nothing about the card, the Seller or the keys goes to the log.
    console.warn('seller-removal-notify: push skipped');
    return 0;
  }
}
