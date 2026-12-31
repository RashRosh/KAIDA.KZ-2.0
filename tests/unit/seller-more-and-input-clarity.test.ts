import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { SellerI18nProvider } from '../../src/i18n/SellerI18nProvider';
import { loadDictionary } from '../../src/i18n/dictionaries';
import type { Locale } from '../../src/i18n/config';
import { sellerKk } from '../../src/i18n/dictionaries/seller.kk';
import { sellerRu } from '../../src/i18n/dictionaries/seller.ru';
import type { OfferDraftView } from '../../src/modules/offers/drafts/offer-draft.contract';
import type { SellerChangeSetItemView } from '../../src/modules/seller-input/contracts/seller-change-set.contract';
import type { SellerCard } from '../../src/app/seller/_components/card-model';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { SellerMore } from '../../src/app/seller/_components/SellerMore';
import {
  draftNeedsSellerDecision,
  extractDraftSourceSnippet,
  orderReviewDraftRows,
} from '../../src/app/seller/_components/SellerTextInputReview';
import { groupConfirmOperations } from '../../src/app/seller/change-sets/[id]/_components/SellerConfirmChange';
import { ActualityTask, selectOneTapConfirmableCards } from '../../src/app/seller/_components/ActualityScreens';
import { resolvePushCopyKeys } from '../../src/app/seller/_components/PushToggle';

async function renderWithSellerI18n(locale: Locale, element: React.ReactElement): Promise<string> {
  await Promise.all([loadDictionary('buyer', locale), loadDictionary('seller', locale)]);
  const inner = createElement(
    SellerI18nProvider,
    null as unknown as Parameters<typeof SellerI18nProvider>[0],
    element,
  );
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale: locale } as Parameters<typeof I18nProvider>[0], inner),
  );
}

describe('SellerMore redesigned layout, stats sheet, icons, and RU/KK parity (Wave 2B)', () => {
  for (const locale of ['ru', 'kk'] as const) {
    it(`renders account, buyer-mode switch, 2 quick cards, grouped rows, compact legal links, and separated logout (${locale})`, async () => {
      const html = await renderWithSellerI18n(
        locale,
        createElement(SellerMore, {
          complaintsEnabled: true,
          awaitingComplaintsCount: 3,
          archiveCount: 2,
          hasPoints: true,
          initialPhone: '+77001234567',
          supportTelegram: { username: 'kaidasup', handle: '@kaidasup', url: 'https://t.me/kaidasup' },
          supportWhatsapp: { phone: '77001234567', displayPhone: '+77001234567', url: 'https://wa.me/77001234567' },
        }),
      );

      // Account card
      expect(html).toContain('+7 700 123 45 67');
      expect(html).toContain(locale === 'ru' ? 'Вход по этому номеру' : 'Осы нөмір арқылы кіру');

      // Explicit Buyer-mode switch card -> /
      expect(html).toContain('data-testid="seller-more-buyer-mode"');
      expect(html).toContain('href="/"');
      expect(html).toContain(locale === 'ru' ? 'Режим покупателя' : 'Сатып алушы режимі');
      expect(html).toContain(locale === 'ru' ? 'Посмотреть товары рядом' : 'Жақын жердегі тауарларды көру');

      // Two priority quick-access cards (Актуальность + Статистика)
      expect(html).toContain('data-testid="seller-more-actuality"');
      expect(html).toContain('href="/seller?actuality=1"');
      expect(html).toContain(locale === 'ru' ? 'Актуальность' : 'Өзектілік');
      expect(html).toContain(locale === 'ru' ? 'Цены и наличие' : 'Баға мен бар-жоғы');

      expect(html).toContain('data-testid="seller-more-stats"');
      expect(html).toContain('aria-haspopup="dialog"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('Статистика');
      expect(html).toContain(locale === 'ru' ? 'Интерес к товарам' : 'Тауарларға қызығушылық');

      // Grouped Management card with flag (complaints) + real awaiting badge + archive-box (archive)
      expect(html).toContain('data-testid="more-complaints"');
      expect(html).toContain('data-testid="more-complaints-count">3<');
      expect(html).toContain('data-testid="more-archive"');
      expect(html).toContain(locale === 'ru' ? 'Архив · 2' : 'Мұрағат · 2');

      // Support + direct InlineLanguage
      expect(html).toContain('data-testid="seller-more-support"');
      expect(html).toContain('data-testid="seller-more-support-whatsapp"');
      expect(html).toContain('РУС');
      expect(html).toContain('ҚАЗ');

      // Compact legal links before separated Logout card
      expect(html).toContain('data-testid="seller-more-privacy"');
      expect(html).toContain('data-testid="seller-more-terms"');
      expect(html).toContain('data-testid="seller-more-logout-section"');
      expect(html).toContain('data-testid="seller-more-logout"');
      expect(html).toContain(locale === 'ru' ? 'Выйти из аккаунта' : 'Аккаунттан шығу');

      // Visual hierarchy order: buyer-mode < quick cards < complaints < support < legal < logout
      const buyerModePos = html.indexOf('data-testid="seller-more-buyer-mode"');
      const actualityPos = html.indexOf('data-testid="seller-more-actuality"');
      const statsPos = html.indexOf('data-testid="seller-more-stats"');
      const complaintsPos = html.indexOf('data-testid="more-complaints"');
      const supportPos = html.indexOf('data-testid="seller-more-support"');
      const privacyPos = html.indexOf('data-testid="seller-more-privacy"');
      const logoutPos = html.indexOf('data-testid="seller-more-logout-section"');
      expect(buyerModePos).toBeLessThan(actualityPos);
      expect(actualityPos).toBeLessThan(statsPos);
      expect(statsPos).toBeLessThan(complaintsPos);
      expect(complaintsPos).toBeLessThan(supportPos);
      expect(supportPos).toBeLessThan(privacyPos);
      expect(privacyPos).toBeLessThan(logoutPos);

      if (locale === 'kk') {
        expect(html).not.toContain('Режим покупателя');
        expect(html).not.toContain('Посмотреть товары рядом');
        expect(html).not.toContain('Цены и наличие');
        expect(html).not.toContain('Интерес к товарам');
        expect(html).not.toContain('Выйти из аккаунта');
      }
    });
  }

  it('hides fake zero complaints badge and fails closed when WhatsApp/Telegram env is empty', async () => {
    const html = await renderWithSellerI18n(
      'ru',
      createElement(SellerMore, {
        complaintsEnabled: true,
        awaitingComplaintsCount: 0,
        archiveCount: null,
        supportTelegram: null,
        supportWhatsapp: null,
        initialPhone: '+77001234567',
      }),
    );

    expect(html).toContain('data-testid="more-complaints"');
    expect(html).not.toContain('data-testid="more-complaints-count"');
    expect(html).not.toContain('data-testid="more-archive"');
    expect(html).not.toContain('data-testid="seller-more-support"');
    expect(html).not.toContain('data-testid="seller-more-support-whatsapp"');
  });

  it('opens Stats Sheet with real SellerFeedbackSummaryBlock when hasPoints is true/undefined and honest copy when false', async () => {
    const htmlWithPoints = await renderWithSellerI18n(
      'ru',
      createElement(SellerMore, {
        hasPoints: true,
        initialPhone: '+77001234567',
        initialStatsOpen: true,
      }),
    );
    expect(htmlWithPoints).toContain('role="dialog"');
    expect(htmlWithPoints).toContain('Интерес покупателей · 7 дней');
    expect(htmlWithPoints).toContain('data-testid="seller-feedback-summary"');
    expect(htmlWithPoints).not.toContain('data-testid="seller-more-stats-unavailable"');

    const htmlDefaultUndefined = await renderWithSellerI18n(
      'ru',
      createElement(SellerMore, {
        initialPhone: '+77001234567',
        initialStatsOpen: true,
      }),
    );
    expect(htmlDefaultUndefined).toContain('data-testid="seller-feedback-summary"');

    for (const locale of ['ru', 'kk'] as const) {
      const htmlNoPoints = await renderWithSellerI18n(
        locale,
        createElement(SellerMore, {
          hasPoints: false,
          initialPhone: '+77001234567',
          initialStatsOpen: true,
        }),
      );
      expect(htmlNoPoints).toContain('role="dialog"');
      expect(htmlNoPoints).toContain('data-testid="seller-more-stats-unavailable"');
      expect(htmlNoPoints).toContain(
        locale === 'ru'
          ? 'Статистика появится после добавления торговой точки'
          : 'Статистика сауда нүктесін қосқаннан кейін көрінеді',
      );
      expect(htmlNoPoints).not.toContain('data-testid="seller-feedback-summary"');
      expect(htmlNoPoints).not.toMatch(/спрос|demand/i);
    }
  });

  it('uses unified KaidaIcon semantic icons across SellerMore, PushToggle, InlineLanguage, and PwaInstallRow', () => {
    const sellerMoreSrc = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', '_components', 'SellerMore.tsx'),
      'utf8',
    );
    expect(sellerMoreSrc).toContain('name="switch-role"');
    expect(sellerMoreSrc).toContain('name="clock"');
    expect(sellerMoreSrc).toContain('name="chart"');
    expect(sellerMoreSrc).toContain('name="flag"');
    expect(sellerMoreSrc).not.toContain('name="alert"');
    expect(sellerMoreSrc).toContain('name="archive-box"');
    expect(sellerMoreSrc).toContain('name="logout"');
    expect(sellerMoreSrc).not.toContain('name="left"');
    expect(sellerMoreSrc).toContain('name="external"');
    expect(sellerMoreSrc).toContain('<PushToggle variant="row" grouped />');
    expect(sellerMoreSrc).toContain('<PwaInstallRow variant="seller" grouped />');

    const sellerMoreCss = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', '_components', 'seller-more.module.css'),
      'utf8',
    );
    expect(sellerMoreCss).toContain('.groupedCard:empty');
    expect(sellerMoreCss).toContain('@container');

    const pushSrc = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', '_components', 'PushToggle.tsx'),
      'utf8',
    );
    expect(pushSrc).toContain('KaidaIcon');
    expect(pushSrc).not.toContain('<Ic ');

    const langSrc = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', '_kaida', 'InlineLanguage.tsx'),
      'utf8',
    );
    expect(langSrc).toContain('KaidaIcon');
    expect(langSrc).not.toContain('<Ic ');

    const pwaSrc = readFileSync(
      join(process.cwd(), 'src', 'app', '_components', 'PwaInstallRow.tsx'),
      'utf8',
    );
    expect(pwaSrc).toContain('KaidaIcon');
    expect(pwaSrc).not.toContain('<svg');
  });
});

describe('Seller Text / Voice / Photo input & review clarity (§41)', () => {
  it('places example right next to SellerTextInput textarea and preserves text + point on retry', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', '_components', 'SellerTextInput.tsx'),
      'utf8',
    );
    expect(sellerRu['textInput.label']).toBe('Список товаров');
    expect(sellerRu['textInput.example']).toBe('Например: Мёд 2300 за кг');
    expect(src).toContain('data-testid="text-input-example"');
    expect(src).toContain('data-testid="text-input-retry"');
    expect(src).toContain('POINT_STORAGE_KEY');
    // Example appears inside the textarea field group right before the textarea (not separated by point selector).
    expect(src.indexOf('data-testid="text-input-example"')).toBeGreaterThan(
      src.indexOf('data-testid="text-input-target"'),
    );
    expect(src.indexOf('data-testid="text-input-example"')).toBeLessThan(
      src.indexOf('id="seller-text-input"'),
    );
  });

  it('shows voice language + time limit before recording and «Ввести текстом» fallback on mic denial', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', '_components', 'SellerVoiceInput.tsx'),
      'utf8',
    );
    expect(sellerRu['voice.preRecordInfo']).toContain('Русская речь');
    expect(sellerRu['voice.preRecordInfo']).toContain('1 минуты');
    expect(sellerRu['voice.writeTextFallback']).toBe('Ввести текстом');
    expect(sellerKk['voice.writeTextFallback']).toBe('Мәтінмен енгізу');
    expect(src).toContain('data-testid="voice-pre-record-info"');
    expect(src).toContain("t('voice.writeTextFallback')");
  });

  it('labels photo price list «Фото прайса · до 3» with order badges, non-publish note, and per-file replace', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', '_components', 'SellerPhotoInput.tsx'),
      'utf8',
    );
    expect(sellerRu['photo.sectionTitle']).toBe('Фото прайса · до 3');
    expect(sellerKk['photo.sectionTitle']).toBe('Прайс фотосы · 3-ке дейін');
    expect(src).toContain('data-testid="photo-section-heading"');
    expect(src).toContain('data-testid="photo-review-note"');
    expect(src).toContain('photo-order-');
    expect(src).toContain('photo-replace-');
    expect(src).toContain('data-testid="photo-failed-replace"');
  });

  it('orders rows needing seller decision first and only extracts non-empty source snippets', () => {
    const ordered = orderReviewDraftRows([
      { id: 'ready-1', needsDecision: false },
      { id: 'decision-1', needsDecision: true },
      { id: 'ready-2', needsDecision: false },
      { id: 'decision-2', needsDecision: true },
    ]);
    expect(ordered.map((row) => row.id)).toEqual(['decision-1', 'decision-2', 'ready-1', 'ready-2']);

    expect(draftNeedsSellerDecision({ missing: ['showcase.fieldPrice'] })).toBe(true);
    expect(draftNeedsSellerDecision({ missing: [], choices: ['1500', '1800'] })).toBe(true);
    expect(draftNeedsSellerDecision({ missing: [], uncertain: { message: 'check' } })).toBe(true);
    expect(draftNeedsSellerDecision({ missing: [], changed: true })).toBe(true);
    expect(draftNeedsSellerDecision({ missing: [] })).toBe(false);

    const makeDraft = (sourceQuote: string | null | undefined): Pick<OfferDraftView, 'payload'> => ({
      payload: {
        title: 'Мёд',
        productId: null,
        price: '2300',
        unit: { code: 'kg' },
        pack: null,
        sellerComment: '',
        photoIds: [],
        points: [],
        aiHints: sourceQuote === undefined
          ? undefined
          : { source: 'text', inputId: '11111111-1111-4111-8111-111111111111', uncertainFields: [], sourceQuote },
      },
    });
    expect(extractDraftSourceSnippet(makeDraft('мёд 2300 кг'))).toBe('мёд 2300 кг');
    expect(extractDraftSourceSnippet(makeDraft('   '))).toBeNull();
    expect(extractDraftSourceSnippet(makeDraft(null))).toBeNull();
    expect(extractDraftSourceSnippet(makeDraft(undefined))).toBeNull();
  });
});

describe('SellerConfirmChange grouping and version conflict clarity (§21, §41)', () => {
  const makeItem = (id: string, action: SellerChangeSetItemView['action'], locationId: string): SellerChangeSetItemView => ({
    id,
    action,
    cardId: '22222222-2222-4222-8222-222222222222',
    product: { id: '33333333-3333-4333-8333-333333333333', name: 'Товар' },
    location: { id: locationId, name: `Точка ${locationId}`, addressText: 'Алматы' },
    price: { amount: '1500', unit: 'кг', currency: 'KZT', unitChoice: { code: 'kg' } },
    sellerComment: null,
    packLabel: null,
  } as unknown as SellerChangeSetItemView);

  it('groups mixed operations into New / Updated / Hidden and counts unique affected points', () => {
    const grouped = groupConfirmOperations([
      makeItem('1', 'create_offer', 'loc-1'),
      makeItem('2', 'update_offer', 'loc-1'),
      makeItem('3', 'activate_offer', 'loc-2'),
      makeItem('4', 'deactivate_offer', 'loc-3'),
    ]);

    expect(grouped.created.map((i) => i.id)).toEqual(['1']);
    expect(grouped.updated.map((i) => i.id)).toEqual(['2', '3']);
    expect(grouped.hidden.map((i) => i.id)).toEqual(['4']);
    expect(grouped.uniquePointCount).toBe(3);
    expect(grouped.isMixed).toBe(true);
  });

  it('uses explicit conflict heading, side-by-side comparison, and disabled republish button until refreshed', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'app', 'seller', 'change-sets', '[id]', '_components', 'SellerConfirmChange.tsx'),
      'utf8',
    );
    expect(sellerRu['confirm.conflictHeading']).toBe('Цена уже изменилась. Сравните значения.');
    expect(sellerKk['confirm.conflictHeading']).toBe('Баға өзгеріп кетті. Мәндерді салыстырыңыз.');
    expect(src).toContain('data-testid="confirm-conflict-heading"');
    expect(src).toContain('data-testid="confirm-conflict-compare"');
    expect(src).toContain('data-testid="confirm-republish-disabled"');
  });
});

describe('ActualityScreens and PushToggle clarity (§41)', () => {
  const makeCard = (
    cardId: string,
    stage: 'fresh' | 'ageing' | 'hidden' | 'archived',
    due: boolean,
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
      status: 'active',
      sellerComment: null,
      revision: 1,
      updatedAt: '2026-12-30T10:00:00.000Z',
    },
    commonPrice: '1200',
    lowestPrice: '1200',
    actuality: { days: stage === 'hidden' ? 8 : 3, stage, due, archived: stage === 'archived', lastConfirmedAt: '2026-12-27T10:00:00.000Z' },
  } as unknown as SellerCard);

  it('never includes hidden, archived, or non-due cards in one-tap confirmation', () => {
    const visibleDue = makeCard('c1', 'ageing', true);
    const hiddenDue = makeCard('c2', 'hidden', true);
    const archivedCard = makeCard('c3', 'archived', true);
    const freshNotDue = makeCard('c4', 'fresh', false);

    const confirmable = selectOneTapConfirmableCards([visibleDue, hiddenDue, archivedCard, freshNotDue]);
    expect(confirmable.map((c) => c.cardId)).toEqual(['c1']);
  });

  it('renders «Подтвердить цену и наличие · N», «Проверить по одному», and expired visibility explanation', async () => {
    const visibleDue = makeCard('c1', 'ageing', true);
    const hiddenDue = makeCard('c2', 'hidden', true);

    const html = await renderWithSellerI18n(
      'ru',
      createElement(ActualityTask, {
        due: [visibleDue, hiddenDue],
        oneTap: [visibleDue, hiddenDue],
        busy: false,
        error: false,
        onCheck: vi.fn(),
        onConfirmAll: vi.fn(),
      }),
    );

    expect(html).toContain('Подтвердить цену и\u00a0наличие · 1');
    expect(html).toContain('Проверить по\u00a0одному');
    expect(html).toContain('data-testid="actuality-one-tap-scope"');
    expect(html).toContain('data-testid="actuality-expired-visibility"');
    expect(html).not.toContain('Всё актуально');
  });

  it('labels PushToggle for seller reminders, explains browser settings when denied, and never promises buyer alerts', () => {
    expect(resolvePushCopyKeys('off')).toEqual({ labelKey: 'push.enable', hintKey: 'push.enableHint' });
    expect(resolvePushCopyKeys('denied')).toEqual({ labelKey: 'push.enable', hintKey: 'push.denied' });
    expect(sellerRu['push.enable']).toBe('Напоминать об обновлении товаров');
    expect(sellerRu['push.denied']).toContain('настройки сайта');
    expect(sellerRu['push.enableHint']).toContain('Покупательских уведомлений нет');
    expect(sellerKk['push.enable']).toBe('Тауарларды жаңарту туралы еске салу');
    expect(sellerKk['push.denied']).toContain('сайт баптаулары');
  });

  it('keeps 100% RU/KK key parity and zero Russian «черновик» fragments in seller.kk.ts', () => {
    expect(Object.keys(sellerKk).sort()).toEqual(Object.keys(sellerRu).sort());
    for (const [key, value] of Object.entries(sellerKk)) {
      expect(value, key).not.toMatch(/черновик/i);
    }
  });
});
