import { describe, expect, it } from 'vitest';
import type { SellerOfferView } from '../../src/modules/offers/contracts/seller-offer.contract';
import { groupCards, showcaseEntries } from '../../src/app/seller/_components/card-model';
import {
  countRemovedCards,
  filterShowcaseEntries,
  filterShowcaseTab,
  resolveShowcaseTab,
} from '../../src/app/seller/_components/showcase-filter';
import {
  notifyCardRemoved,
  removalPushPayload,
  resolveRemovalPushSender,
  type RemovalPushStore,
} from '../../src/modules/reminders/application/card-removed-push';
import type { PushResult, PushTarget } from '../../src/modules/reminders/application/run-actuality-reminders';

// seller-removal-notify (S-REMOVAL-NOTIFY): the «Снятые · N» showcase filter and the best-effort browser push that
// tells the Seller a card was removed by the operator.

const locA = { id: 'loc-a', name: 'Зелёный базар', addressText: 'ул. Жибек Жолы, 53' };
const locB = { id: 'loc-b', name: 'Павильон 12', addressText: 'ул. Рыскулова, 58' };
const removal = { reason: 'photo_mismatch' as const, comment: null, removedAt: '2026-12-12T10:00:00Z' };

function offer(id: string, name: string, loc: typeof locA, removed = false): SellerOfferView {
  return {
    id,
    cardId: `card-${id}`,
    product: { id: null, name },
    location: loc,
    status: 'active',
    buyerVisible: !removed,
    price: { amount: '1500', currency: 'KZT', unit: 'кг', unitChoice: { code: 'kg' } },
    priceOwn: false,
    wholesale: null,
    pack: null,
    packLabel: null,
    sellerComment: null,
    photos: [],
    actuality: { days: 0, stage: 'fresh', due: false },
    removal: removed ? removal : null,
    revision: 1,
    lastConfirmedAt: '2026-12-10T10:00:00Z',
    updatedAt: '2026-12-10T10:00:00Z',
  } as unknown as SellerOfferView;
}

const entries = showcaseEntries(groupCards([
  offer('1', 'Помидоры', locA, true),
  offer('2', 'Огурцы', locB, true),
  offer('3', 'Яблоки', locA),
]), []);

describe('«Снятые · N» showcase filter', () => {
  it('counts only cards removed by the operator', () => {
    expect(countRemovedCards(entries)).toBe(2);
    expect(countRemovedCards(entries.filter((entry) => entry.kind === 'card' && !entry.card.removal))).toBe(0);
  });

  it('opens the removed tab only while some card is removed', () => {
    expect(resolveShowcaseTab('removed', { removed: 2 })).toBe('removed');
    expect(resolveShowcaseTab('removed', { removed: 0 })).toBe('all');
    expect(resolveShowcaseTab('drafts', { removed: 2 })).toBe('drafts');
    expect(resolveShowcaseTab(null, { removed: 2 })).toBe('all');
  });

  it('keeps only removed cards in the removed tab and everything in «Все»', () => {
    const names = (list: typeof entries) => list.map((entry) => entry.kind === 'card' ? entry.card.lead.product.name : 'draft');
    expect(names(filterShowcaseTab(entries, 'removed')).sort()).toEqual(['Огурцы', 'Помидоры']);
    expect(filterShowcaseTab(entries, 'all')).toHaveLength(3);
  });

  it('combines with the search and the point filter', () => {
    const removedOnly = filterShowcaseTab(entries, 'removed');
    expect(filterShowcaseEntries(removedOnly, { query: 'огур', locationId: null })).toHaveLength(1);
    expect(filterShowcaseEntries(removedOnly, { query: '', locationId: locA.id })).toHaveLength(1);
    expect(filterShowcaseEntries(removedOnly, { query: 'яблоки', locationId: null })).toHaveLength(0);
  });
});

const target = (n: number): PushTarget => ({ endpoint: `https://push.invalid/${n}`, p256dh: 'p', auth: 'a' });

function fakeStore(over: Partial<RemovalPushStore> = {}): RemovalPushStore & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    findOwnerUserId: async () => 'owner-1',
    listSubscriptions: async () => [target(1), target(2)],
    deleteSubscription: async (endpoint) => { deleted.push(endpoint); },
    ...over,
  };
}

const card = { sellerId: 'seller-1', cardId: 'card-42', title: 'Помидоры' };

describe('best-effort browser push when a card is removed', () => {
  it('builds the agreed text and a link that opens the removed card', () => {
    expect(JSON.parse(removalPushPayload(card))).toMatchObject({
      title: 'Карточка снята оператором',
      body: '«Помидоры» скрыта от покупателей. Откройте, чтобы исправить и вернуть на витрину.',
      url: '/seller?card=card-42',
    });
  });

  it('sends one notification to every device of the owner', async () => {
    const sent: string[] = [];
    const store = fakeStore();
    const delivered = await notifyCardRemoved(card, {
      store,
      send: async (to, payload) => { sent.push(to.endpoint); expect(JSON.parse(payload).url).toBe('/seller?card=card-42'); return 'ok'; },
    });
    expect(delivered).toBe(2);
    expect(sent).toEqual([target(1).endpoint, target(2).endpoint]);
    expect(store.deleted).toEqual([]);
  });

  it('drops a subscription the push service says is gone', async () => {
    const store = fakeStore();
    const results: PushResult[] = ['gone', 'ok'];
    const delivered = await notifyCardRemoved(card, { store, send: async () => results.shift()! });
    expect(delivered).toBe(1);
    expect(store.deleted).toEqual([target(1).endpoint]);
  });

  it('does nothing without a sender (push not configured), an owner login or a device', async () => {
    let calls = 0;
    const send = async () => { calls += 1; return 'ok' as const; };
    expect(await notifyCardRemoved(card, { store: fakeStore(), send: null })).toBe(0);
    expect(await notifyCardRemoved(card, { store: fakeStore({ findOwnerUserId: async () => null }), send })).toBe(0);
    expect(await notifyCardRemoved(card, { store: fakeStore({ listSubscriptions: async () => [] }), send })).toBe(0);
    expect(calls).toBe(0);
  });

  it('never throws when the sender or the store fails', async () => {
    const throwing = async (): Promise<PushResult> => { throw new Error('network'); };
    await expect(notifyCardRemoved(card, { store: fakeStore(), send: throwing })).resolves.toBe(0);
    await expect(notifyCardRemoved(card, {
      store: fakeStore({ listSubscriptions: async () => { throw new Error('db'); } }),
      send: async () => 'ok',
    })).resolves.toBe(0);
    // One failing device does not stop the others.
    const results: (PushResult | Error)[] = [new Error('x'), 'ok'];
    await expect(notifyCardRemoved(card, {
      store: fakeStore(),
      send: async () => { const next = results.shift()!; if (next instanceof Error) throw next; return next; },
    })).resolves.toBe(1);
  });

  it('is off without VAPID keys and uses an injected sender when given', () => {
    expect(resolveRemovalPushSender(undefined, {})).toBeNull();
    const injected = async () => 'ok' as const;
    expect(resolveRemovalPushSender(injected, {})).toBe(injected);
    expect(resolveRemovalPushSender(null, {
      WEB_PUSH_VAPID_PUBLIC_KEY: 'x', WEB_PUSH_VAPID_PRIVATE_KEY: 'y', WEB_PUSH_SUBJECT: 'mailto:a@b.invalid',
    })).toBeNull();
    // Malformed keys switch push off instead of throwing into the removal.
    expect(resolveRemovalPushSender(undefined, {
      WEB_PUSH_VAPID_PUBLIC_KEY: 'x', WEB_PUSH_VAPID_PRIVATE_KEY: 'y', WEB_PUSH_SUBJECT: 'mailto:a@b.invalid',
    })).toBeNull();
  });
});
