import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import type { Locale } from '../../src/i18n/config';
import { loadDictionary } from '../../src/i18n/dictionaries';
import type { ReportEvidence } from '../../src/modules/moderation/contracts/report.contract';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, back: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/more',
}));

import { BuyerReportFlow } from '../../src/app/(buyer)/offers/[id]/BuyerReportFlow';
import { BuyerMore } from '../../src/app/(buyer)/more/BuyerMore';
import { BuyerHelpView } from '../../src/app/(buyer)/more/help/BuyerHelpView';
import { SortControl } from '../../src/app/(buyer)/_ui/SortPopover';

async function renderBuyer(locale: Locale, node: React.ReactElement): Promise<string> {
  await loadDictionary('buyer', locale);
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale: locale } as Parameters<typeof I18nProvider>[0], node),
  );
}

const sampleEvidence: ReportEvidence = {
  offerId: '10000000-0000-4000-8000-000000000001',
  cardId: '40000000-0000-4000-8000-000000000001',
  version: 'v1',
  locale: 'ru',
  title: 'Корюшка свежая',
  pack: null,
  originalComment: null,
  displayedComment: null,
  points: [
    {
      offerId: '10000000-0000-4000-8000-000000000001',
      locationId: '30000000-0000-4000-8000-000000000001',
      name: 'Павильон 7',
      address: 'Алматы, Жибек Жолы 53',
      amount: '2400',
      currency: 'KZT',
      basis: 'кг',
    },
  ],
  photoIds: ['20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002'],
};

describe('UI-32-01..03: BuyerReportFlow clarity and single recipient notice', () => {
  it('renders full-row reason list without repeated privacy notice on step 1 and marks preserved selection', async () => {
    const html = await renderBuyer('ru', createElement(BuyerReportFlow, {
      offerId: sampleEvidence.offerId,
      onClose: () => {},
      initialContext: sampleEvidence,
      initialStep: 'reason',
      initialReason: 'price_mismatch',
    }));

    expect(html).toContain('data-reason="price_mismatch"');
    expect(html).toContain('aria-current="true"');
    // Checkmark + right chevron on preserved selected row
    expect(html).toContain('M5 13l4 4L19 7');
    expect(html).toContain('M9 5l7 7-7 7');
    // Privacy notice is NOT repeated on step 1
    expect(html).not.toContain('Ваше сообщение увидит оператор');
  });

  it('uses chosen reason as details heading, removes duplicate Комментарий heading, wires PII hint, and states recipient once', async () => {
    const htmlRu = await renderBuyer('ru', createElement(BuyerReportFlow, {
      offerId: sampleEvidence.offerId,
      onClose: () => {},
      initialContext: sampleEvidence,
      initialStep: 'comment',
      initialReason: 'price_mismatch',
      initialText: 'На витрине 2600',
    }));

    expect(htmlRu).toContain('<h1 tabindex="-1">Цена другая</h1>');
    expect(htmlRu).not.toContain('>Комментарий</h1>');
    expect(htmlRu).toContain('Что отличалось? · по желанию');
    expect(htmlRu).toContain('aria-describedby="report-hint report-privacy"');
    expect(htmlRu).toContain('id="report-hint">Не указывайте имена, номера телефонов и другие личные данные.</span>');
    expect(htmlRu.match(/Ваше сообщение увидит оператор/g)).toHaveLength(1);
    expect(htmlRu).toContain('На витрине 2600');

    const htmlKk = await renderBuyer('kk', createElement(BuyerReportFlow, {
      offerId: sampleEvidence.offerId,
      onClose: () => {},
      initialContext: sampleEvidence,
      initialStep: 'comment',
      initialReason: 'price_mismatch',
    }));
    expect(htmlKk).toContain('<h1 tabindex="-1">Бағасы басқа</h1>');
    expect(htmlKk).toContain('Не өзгеше болды? · міндетті емес');
  });

  it('preserves selected photo on photo_mismatch step', async () => {
    const html = await renderBuyer('ru', createElement(BuyerReportFlow, {
      offerId: sampleEvidence.offerId,
      onClose: () => {},
      initialContext: sampleEvidence,
      initialStep: 'comment',
      initialReason: 'photo_mismatch',
      initialPhotoId: sampleEvidence.photoIds[1],
    }));

    expect(html).toContain('<h1 tabindex="-1">Не как на фото</h1>');
    expect(html).toContain('Какое фото?');
    expect(html).toContain('aria-pressed="true"');
  });
});

describe('BuyerMore redesigned layout, quick cards, unified KaidaIcon, and RU/KK parity (Wave 2B)', () => {
  it('renders account, Для вас + Моя витрина cards, help-circle, external support, inline language, compact legal links, and bottom logout', async () => {
    const htmlRu = await renderBuyer('ru', createElement(BuyerMore, {
      supportTelegram: { username: 'kaida_support', handle: '@kaida_support', url: 'https://t.me/kaida_support' },
      supportWhatsapp: { phone: '77001234567', displayPhone: '+77001234567', url: 'https://wa.me/77001234567' },
      initialPhone: '+77001234567',
      initialIsSeller: true,
    }));

    // Account card
    expect(htmlRu).toContain('+7 700 123 45 67');
    expect(htmlRu).toContain('Вход по этому номеру');

    // Quick-access card 1: Для вас -> /for-you with sparkles icon
    expect(htmlRu).toContain('data-testid="buyer-more-for-you"');
    expect(htmlRu).toContain('href="/for-you"');
    expect(htmlRu).toContain('Для вас');
    expect(htmlRu).toContain('По вашим интересам');
    expect(htmlRu).toContain('M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3z');

    // Quick-access card 2: Existing seller gets «Моя витрина» + «Перейти в кабинет» with storefront icon (NOT pin)
    const sellerCardIdx = htmlRu.indexOf('data-testid="buyer-more-seller-entry"');
    const helpIndex = htmlRu.indexOf('data-testid="buyer-more-help"');
    const sellerSlice = htmlRu.slice(sellerCardIdx, helpIndex);
    expect(sellerSlice).toContain('Моя витрина');
    expect(sellerSlice).toContain('Перейти в кабинет');
    expect(sellerSlice).not.toContain('Я продавец');
    expect(sellerSlice).toContain('M3 9l1.5-5h15L21 9');

    // Help row uses help-circle icon (NOT info) and right chevron
    const tgIndex = htmlRu.indexOf('data-testid="buyer-more-support"');
    const helpSlice = htmlRu.slice(helpIndex, tgIndex);
    expect(helpSlice).toContain('Как работает KAIDA');
    expect(helpSlice).toContain('M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2.2-2.3 3.4');
    expect(helpSlice).toContain('M9 5l7 7-7 7');

    // External diagonal arrow on Telegram & WhatsApp support links
    const waIndex = htmlRu.indexOf('data-testid="buyer-more-support-whatsapp"');
    const privacyIndex = htmlRu.indexOf('data-testid="buyer-more-privacy"');
    const termsIndex = htmlRu.indexOf('data-testid="buyer-more-terms"');
    expect(htmlRu.slice(tgIndex, waIndex)).toContain('M14 4h6v6');
    expect(htmlRu.slice(waIndex, privacyIndex)).toContain('M14 4h6v6');

    // Direct inline language toggle
    expect(htmlRu).toContain('РУС');
    expect(htmlRu).toContain('ҚАЗ');

    // Logout is at the bottom after compact legal links, with door-arrow icon (never back arrow)
    const logoutIndex = htmlRu.indexOf('data-testid="buyer-more-logout"');
    expect(privacyIndex).toBeLessThan(termsIndex);
    expect(logoutIndex).toBeGreaterThan(termsIndex);
    const logoutSlice = htmlRu.slice(logoutIndex);
    expect(logoutSlice).toContain('Выйти из аккаунта');
    expect(logoutSlice).toContain('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4');
    expect(logoutSlice).not.toContain('M15 5l-7 7 7 7');

    // Never duplicates bottom nav items (Поиск, Рядом, Сохранённое) inside <main>
    const mainMatch = htmlRu.match(/<main[^>]*>([\s\S]*?)<\/main>/);
    expect(mainMatch).not.toBeNull();
    const mainHtml = mainMatch![1]!;
    expect(mainHtml).not.toContain('href="/nearby"');
    expect(mainHtml).not.toContain('href="/favourites"');

    // Kazakh signed-in seller rendering with zero Russian leaks
    const htmlKk = await renderBuyer('kk', createElement(BuyerMore, {
      initialPhone: '+77001234567',
      initialIsSeller: true,
    }));
    expect(htmlKk).toContain('Сіз үшін');
    expect(htmlKk).toContain('Топтамаңыз бойынша');
    expect(htmlKk).toContain('Менің витринам');
    expect(htmlKk).toContain('Кабинетке өту');
    expect(htmlKk).toContain('Аккаунттан шығу');
    expect(htmlKk).not.toContain('Для вас');
    expect(htmlKk).not.toContain('Моя витрина');
    expect(htmlKk).not.toContain('Выйти из аккаунта');
  });

  it('renders guest sign-in card, Продавцам / Сатушыларға, hides logout and unset WhatsApp, and keeps >=44px language controls', async () => {
    const htmlRu = await renderBuyer('ru', createElement(BuyerMore, {
      initialPhone: null,
      initialIsSeller: false,
      supportTelegram: null,
      supportWhatsapp: null,
    }));
    expect(htmlRu).toContain('Войти');
    expect(htmlRu).toContain('Чтобы сохранять товары в Сохранённое');
    expect(htmlRu).toContain('Продавцам');
    expect(htmlRu).toContain('Открыть витрину');
    expect(htmlRu).not.toContain('Моя витрина');
    expect(htmlRu).not.toContain('data-testid="buyer-more-logout"');
    expect(htmlRu).not.toContain('data-testid="buyer-more-support"');
    expect(htmlRu).not.toContain('data-testid="buyer-more-support-whatsapp"');

    const htmlKk = await renderBuyer('kk', createElement(BuyerMore, {
      initialPhone: null,
      initialIsSeller: false,
    }));
    expect(htmlKk).toContain('Сатушыларға');
    expect(htmlKk).toContain('Витрина ашу');
    expect(htmlKk).not.toContain('data-testid="buyer-more-logout"');
    expect(htmlKk).not.toContain('Открыть витрину');

    const buyerMoreSrc = readFileSync(join(process.cwd(), 'src/app/(buyer)/more/BuyerMore.tsx'), 'utf8');
    expect(buyerMoreSrc).toContain('KaidaIcon');
    expect(buyerMoreSrc).not.toContain('<Ic ');
    expect(buyerMoreSrc).toContain('name="sparkles"');
    expect(buyerMoreSrc).toContain('name="storefront"');
    expect(buyerMoreSrc).toContain('name="help-circle"');
    expect(buyerMoreSrc).not.toContain('name="info"');

    const css = readFileSync(join(process.cwd(), 'src/app/(buyer)/more/buyer-more.module.css'), 'utf8');
    expect(css).toContain('min-height: 44px;');
    expect(css).toContain('@container');
  });
});

describe('§35: BuyerHelpView question structure and honest copy', () => {
  it.each([
    ['ru', 'Что значит «8 ч»', 'Как связаться с продавцом', 'Где мои сохранённые товары', 'К поиску'],
    ['kk', '«8 сағ»', 'Сатушымен қалай байланысып', 'Сақталған тауарларым', 'Іздеуге'],
  ] as const)('renders question headings, concise answers with disclosures, no честно отмечено, and distinct Back/Search in %s', async (locale, q2, q3, q4, toSearch) => {
    const html = await renderBuyer(locale, createElement(BuyerHelpView));

    expect(html).toContain(q2);
    expect(html).toContain(q3);
    expect(html).toContain(q4);
    expect(html).toContain('<details');
    expect(html).not.toContain('честно отмечено');
    expect(html).toContain('data-testid="buyer-help-back"');
    expect(html).toContain('href="/more"');
    expect(html).toContain(`data-testid="buyer-help-to-search" href="/">${toSearch}</a>`);
  });
});

describe('§05: SortPopover uses unified Track C SearchIcon sort and down', () => {
  it('renders SearchIcon name="sort" and name="down"', async () => {
    const html = await renderBuyer('ru', createElement(SortControl, {
      sort: 'relevance',
      direction: 'desc',
      busy: false,
      disabled: false,
      onChoose: () => {},
      onReset: () => {},
    }));
    expect(html).toContain('M8 5v14M4 9l4-4 4 4');
    expect(html).toContain('M6 9l6 6 6-6');
  });
});
