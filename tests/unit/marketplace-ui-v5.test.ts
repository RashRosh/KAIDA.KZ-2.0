import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { SellerI18nProvider } from '../../src/i18n/SellerI18nProvider';
import type { Locale } from '../../src/i18n/config';
import { loadDictionary, translate } from '../../src/i18n/dictionaries';
import { buyerKk } from '../../src/i18n/dictionaries/buyer.kk';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import type { BuyerKey } from '../../src/i18n/keys';
import { unsetOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import {
  actualityView,
  buyerActuality,
  readActualityPolicy,
} from '../../src/modules/offers/actuality/actuality';
import { ARCHIVE_RETENTION_HOURS_DEFAULT } from '../../src/modules/offers/archive/archive';
import type { SearchOffer } from '../../src/modules/search/contracts/search.contract';
import type { SellerCard, ShowcaseEntry } from '../../src/app/seller/_components/card-model';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import {
  computeCardMenuPlacement,
  isConfirmedWithin24h,
  resolveConfirmationDisplay,
  resolveOfferAvailabilityState,
  SearchResultCard,
} from '../../src/app/(buyer)/_ui/SearchResultCard';
import { OfferDetails } from '../../src/app/(buyer)/_ui/offer-details';
import { BuyerMore } from '../../src/app/(buyer)/more/BuyerMore';
import { SellerMore } from '../../src/app/seller/_components/SellerMore';
import { selectOneTapConfirmableCards } from '../../src/app/seller/_components/ActualityScreens';
import { filterShowcaseTab, resolveShowcaseTab } from '../../src/app/seller/_components/showcase-filter';

async function renderBuyer(locale: Locale, node: React.ReactElement): Promise<string> {
  await loadDictionary('buyer', locale);
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale: locale } as Parameters<typeof I18nProvider>[0], node),
  );
}

async function renderSeller(locale: Locale, node: React.ReactElement): Promise<string> {
  await Promise.all([loadDictionary('buyer', locale), loadDictionary('seller', locale)]);
  const inner = createElement(
    SellerI18nProvider,
    null as unknown as Parameters<typeof SellerI18nProvider>[0],
    node,
  );
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale: locale } as Parameters<typeof I18nProvider>[0], inner),
  );
}

function makeOffer(overrides: Partial<SearchOffer> = {}): SearchOffer {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    product: { id: '20000000-0000-4000-8000-000000000001', name: 'Корюшка свежая', nameLocale: 'ru' },
    seller: { id: '30000000-0000-4000-8000-000000000001', displayName: 'Рыбный двор' },
    location: {
      id: '40000000-0000-4000-8000-000000000001',
      name: 'Павильон 7',
      addressText: 'Алматы, Жибек Жолы 53',
      openingHours: unsetOpeningHours(),
      contacts: {
        phoneE164: '+77001112233',
        whatsappPhoneE164: '+77001112233',
        telegramUsername: 'fish_market',
      },
    },
    price: { amount: '2400', currency: 'KZT', unit: 'кг' },
    sellerComment: null,
    routeAvailable: true,
    actuality: { days: 0, ageing: false },
    lastConfirmedAt: '2027-01-02T10:00:00.000Z',
    distanceMeters: 1200,
    ...overrides,
  };
}

describe('ASTAP Marketplace UI v5 — actuality boundaries (23h59m / 24h / 48h / 7d / 14d)', () => {
  const policy = readActualityPolicy({});
  const now = new Date('2027-01-02T12:00:00.000Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

  it('preserves 24/48/168/336h thresholds and 30-day archive retention without modifying policy', () => {
    expect(policy).toEqual({ dueHours: 24, ageingHours: 48, hiddenHours: 168, archiveHours: 336 });
    expect(ARCHIVE_RETENTION_HOURS_DEFAULT).toBe(720);

    // 23h59m: fresh, not due, passes 24h filter
    const at23h59m = ago(23 * 60 + 59);
    expect(actualityView(at23h59m, now, policy)).toEqual({ days: 0, stage: 'fresh', due: false });
    expect(buyerActuality(at23h59m, now, policy)).toEqual({ days: 0, ageing: false });
    expect(isConfirmedWithin24h({ lastConfirmedAt: at23h59m.toISOString() }, now.getTime())).toBe(true);

    // 24h00m: due for seller, excluded from buyer «Подтв. 24 ч»
    const at24h = ago(24 * 60);
    expect(actualityView(at24h, now, policy)).toEqual({ days: 1, stage: 'fresh', due: true });
    expect(isConfirmedWithin24h({ lastConfirmedAt: at24h.toISOString() }, now.getTime())).toBe(false);

    // 48h: ageing/stale -> buyer sees «Уточнить наличие»
    const at48h = ago(48 * 60);
    expect(actualityView(at48h, now, policy)).toEqual({ days: 2, stage: 'ageing', due: true });
    expect(buyerActuality(at48h, now, policy)).toEqual({ days: 2, ageing: true });
    expect(resolveOfferAvailabilityState({ actuality: buyerActuality(at48h, now, policy) })).toBe('check');

    // 7d (168h): hidden from buyers, excluded from bulk one-tap confirm
    const at7d = ago(168 * 60);
    expect(actualityView(at7d, now, policy)).toEqual({ days: 7, stage: 'hidden', due: true });

    // 14d (336h): archived
    const at14d = ago(336 * 60);
    expect(actualityView(at14d, now, policy)).toEqual({ days: 14, stage: 'archived', due: true });

    // Unknown/missing timestamp never passes 24h filter
    expect(isConfirmedWithin24h({ lastConfirmedAt: undefined }, now.getTime())).toBe(false);
    expect(isConfirmedWithin24h({ lastConfirmedAt: 'invalid' }, now.getTime())).toBe(false);
  });

  it('uses explicit «Подтверждено продавцом ...» in RU and «Сатушы растады: ...» in KK', () => {
    const tRu = (key: BuyerKey, params?: Record<string, string | number>) =>
      translate((k) => buyerRu[k as BuyerKey], key, params);
    const tKk = (key: BuyerKey, params?: Record<string, string | number>) =>
      translate((k) => buyerKk[k as BuyerKey], key, params);

    const twoHoursLater = Date.parse('2027-01-02T12:00:00.000Z');
    expect(resolveConfirmationDisplay(makeOffer(), twoHoursLater, 'ru', tRu, false)?.text)
      .toBe('Подтверждено продавцом 2 ч назад');
    expect(resolveConfirmationDisplay(makeOffer(), twoHoursLater, 'kk', tKk, false)?.text)
      .toBe('Сатушы растады: 2 сағ бұрын');
  });
});

describe('ASTAP Marketplace UI v5 — card anatomy, inward menu placement, and real-only actions', () => {
  it('opens left-column menu inward right, right-column menu inward left, and flips upward near bottom nav', () => {
    // 360px 2-column grid, left card
    expect(computeCardMenuPlacement({
      cardLeft: 12,
      cardRight: 175,
      triggerTop: 320,
      triggerBottom: 364,
      viewportWidth: 360,
      viewportHeight: 760,
      containerBottom: 696,
      bottomReserve: 76,
      topReserve: 72,
      menuWidth: 200,
      menuHeight: 150,
    })).toEqual({ hAlign: 'left', vAlign: 'down' });

    // 360px 2-column grid, right card
    expect(computeCardMenuPlacement({
      cardLeft: 185,
      cardRight: 348,
      triggerTop: 320,
      triggerBottom: 364,
      viewportWidth: 360,
      viewportHeight: 760,
      containerBottom: 696,
      bottomReserve: 76,
      topReserve: 72,
      menuWidth: 200,
      menuHeight: 150,
    })).toEqual({ hAlign: 'right', vAlign: 'down' });

    // Near bottom nav: flips upward so menu is never clipped
    expect(computeCardMenuPlacement({
      cardLeft: 185,
      cardRight: 348,
      triggerTop: 610,
      triggerBottom: 654,
      viewportWidth: 360,
      viewportHeight: 760,
      containerBottom: 696,
      bottomReserve: 76,
      topReserve: 72,
      menuWidth: 200,
      menuHeight: 150,
    })).toEqual({ hAlign: 'right', vAlign: 'up' });
  });

  it('renders only real card actions, gates Report on feature flag, omits «Не интересно» and «Где найти»', async () => {
    const htmlFlagOff = await renderBuyer(
      'ru',
      createElement(SearchResultCard, {
        offer: makeOffer({ actuality: { days: 0, ageing: false } }),
        heart: createElement('button', { type: 'button', 'data-testid': 'favourite-heart' }),
        menu: {
          isSaved: false,
          onToggleSave: () => {},
          onShare: () => {},
          reporting: false,
          open: true,
        },
      }),
    );

    expect(htmlFlagOff).toContain('data-testid="card-menu-trigger"');
    expect(htmlFlagOff).toContain('data-testid="card-action-menu"');
    expect(htmlFlagOff).toContain('data-testid="card-menu-save"');
    expect(htmlFlagOff).toContain('data-testid="card-menu-share"');
    expect(htmlFlagOff).not.toContain('data-testid="card-menu-report"');
    expect(htmlFlagOff).not.toContain('Не интересно');
    expect(htmlFlagOff).not.toContain('Где найти');
    expect(htmlFlagOff).toContain('В наличии');
    expect(htmlFlagOff).toContain('1,2 км');
    expect(htmlFlagOff).not.toContain('Мало');

    const htmlFlagOnStale = await renderBuyer(
      'ru',
      createElement(SearchResultCard, {
        offer: makeOffer({ actuality: { days: 3, ageing: true } }),
        heart: createElement('button', { type: 'button', 'data-testid': 'favourite-heart' }),
        menu: {
          isSaved: true,
          onToggleSave: () => {},
          onShare: () => {},
          reporting: true,
          open: true,
        },
      }),
    );

    expect(htmlFlagOnStale).toContain('data-testid="card-menu-report"');
    expect(htmlFlagOnStale).toContain('Сообщить о неточности');
    expect(htmlFlagOnStale).toContain('Убрать из сохранённого');
    expect(htmlFlagOnStale).toContain('Уточнить наличие');
    expect(htmlFlagOnStale).not.toContain('Не интересно');
  });
});

describe('ASTAP Marketplace UI v5 — Offer detail contacts & photos, Profile & PWA row', () => {
  it('renders signed contact buttons, honest 0/1/multi photos, and stale badge on OfferDetails', async () => {
    const base = {
      ...makeOffer({ actuality: { days: 3, ageing: true } }),
      lastConfirmedAt: '2026-12-30T10:00:00.000Z',
      sellerPublicPointsCount: 2,
    };

    const html0 = await renderBuyer('ru', createElement(OfferDetails, { offer: { ...base, photos: [] } }));
    expect(html0).toContain('data-testid="offer-no-photo"');
    expect(html0).toContain('>Позвонить</span>');
    expect(html0).toContain('>WhatsApp</span>');
    expect(html0).toContain('>Telegram</span>');
    expect(html0).toContain('data-testid="offer-stale-status"');
    expect(html0).toContain('Уточнить наличие');

    const html1 = await renderBuyer('ru', createElement(OfferDetails, {
      offer: { ...base, photos: [{ id: '90000000-0000-4000-8000-000000000001' }] },
    }));
    expect(html1).not.toContain('data-testid="offer-no-photo"');
    expect(html1).not.toContain('Предыдущее фото');
    expect(html1).not.toContain('1 / 1');

    const html2 = await renderBuyer('ru', createElement(OfferDetails, {
      offer: {
        ...base,
        photos: [
          { id: '90000000-0000-4000-8000-000000000001' },
          { id: '90000000-0000-4000-8000-000000000002' },
        ],
      },
    }));
    expect(html2).toContain('Предыдущее фото');
    expect(html2).toContain('Следующее фото');
    expect(html2).toContain('1 / 2');
  });

  it('uses unified «Профиль» title, no avatar upload pencil, and removes misleading chevron from PwaInstallRow', async () => {
    const buyerProfile = await renderBuyer('ru', createElement(BuyerMore, {
      initialPhone: '+77001234567',
      initialIsSeller: true,
    }));
    expect(buyerProfile).toContain('>Профиль</h1>');
    expect(buyerProfile).not.toContain('>Ещё</h1>');
    expect(buyerProfile).not.toContain('pencil');

    const sellerProfile = await renderSeller('ru', createElement(SellerMore, {
      initialPhone: '+77001234567',
      hasPoints: true,
    }));
    expect(sellerProfile).toContain('>Профиль</h1>');
    expect(sellerProfile).not.toContain('>Ещё</h1>');
    expect(sellerProfile).not.toContain('pencil');

    const pwaSrc = readFileSync(join(process.cwd(), 'src', 'app', '_components', 'PwaInstallRow.tsx'), 'utf8');
    expect(pwaSrc).not.toContain("name={showIosPanel ? 'down' : 'right'}");
    expect(pwaSrc).not.toContain('styles.chevron');
  });
});

describe('ASTAP Marketplace UI v5 — Seller showcase status filters & bulk eligibility', () => {
  const makeSellerCard = (
    cardId: string,
    opts: { live: boolean; stage: 'fresh' | 'ageing' | 'hidden' | 'archived'; due: boolean },
  ): SellerCard => ({
    cardId,
    offers: [],
    lead: {
      id: cardId,
      cardId,
      product: { id: cardId, name: `Товар ${cardId}` },
      location: { id: 'loc-1', name: 'Точка 1', addressText: 'Алматы', type: 'shop', geo: null },
      price: { amount: '1200', unit: 'кг', currency: 'KZT' },
      wholesale: null,
      packLabel: null,
      photos: [],
      status: opts.live ? 'active' : 'inactive',
      sellerComment: null,
      revision: 1,
      updatedAt: '2027-01-02T10:00:00.000Z',
    },
    commonPrice: '1200',
    lowestPrice: '1200',
    live: opts.live,
    removal: null,
    actuality: opts.live
      ? { days: opts.stage === 'hidden' ? 8 : opts.due ? 2 : 0, stage: opts.stage, due: opts.due, archived: opts.stage === 'archived', lastConfirmedAt: '2027-01-01T10:00:00.000Z' }
      : null,
    updatedAt: '2027-01-02T10:00:00.000Z',
  } as unknown as SellerCard);

  it('filters due, live, hidden cleanly and never bulk-confirms hidden or archived cards', () => {
    const freshCard = makeSellerCard('c-fresh', { live: true, stage: 'fresh', due: false });
    const dueCard = makeSellerCard('c-due', { live: true, stage: 'ageing', due: true });
    const hiddenCard = makeSellerCard('c-hidden', { live: true, stage: 'hidden', due: true });
    const offCard = makeSellerCard('c-off', { live: false, stage: 'fresh', due: false });

    const entries: ShowcaseEntry[] = [freshCard, dueCard, hiddenCard, offCard].map((card) => ({
      kind: 'card',
      card,
      at: card.updatedAt,
    }));

    expect(resolveShowcaseTab('due', { removed: 0 })).toBe('due');
    expect(resolveShowcaseTab('live', { removed: 0 })).toBe('live');
    expect(resolveShowcaseTab('hidden', { removed: 0 })).toBe('hidden');

    expect(filterShowcaseTab(entries, 'due').map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id)).toEqual(['c-due']);
    expect(filterShowcaseTab(entries, 'live').map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id)).toEqual(['c-fresh', 'c-due']);
    expect(filterShowcaseTab(entries, 'hidden').map((e) => e.kind === 'card' ? e.card.cardId : e.draft.id)).toEqual(['c-hidden', 'c-off']);

    // Bulk one-tap strictly excludes hidden/archived/non-due
    expect(selectOneTapConfirmableCards([freshCard, dueCard, hiddenCard, offCard]).map((c) => c.cardId)).toEqual(['c-due']);
  });
});
