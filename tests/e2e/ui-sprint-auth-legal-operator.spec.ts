import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import type { OperatorCardView, OperatorFeedPage } from '@/modules/moderation/contracts/moderation.contract';
import type { OperatorReport, ReportEvidence, ReportPage } from '@/modules/moderation/contracts/report.contract';
import { testDatabaseUrl } from '../integration/database';

const OPERATOR_PHONE = '+77000992503';

function watchPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || /hydrat|did not match|server rendered/i.test(message.text())) {
      errors.push(`console.${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  return errors;
}

async function signInOperator(page: Page) {
  let issuedRes = await page.request.post('/api/auth/otp/request', { data: { phone: OPERATOR_PHONE } });
  if (issuedRes.status() === 429) {
    // Shift challenge timestamp without deleting rows or invalidating parallel workers' sessions.
    const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
    try {
      await pool.query(
        "UPDATE auth_otp_challenges SET created_at = created_at - interval '20 minutes' WHERE phone_e164 = $1",
        [OPERATOR_PHONE],
      );
    } finally {
      await pool.end();
    }
    issuedRes = await page.request.post('/api/auth/otp/request', { data: { phone: OPERATOR_PHONE } });
  }
  expect(issuedRes.status()).toBe(201);
  const issued = await issuedRes.json() as { challenge: { id: string }; delivery: { code: string } };
  const verified = await page.request.post('/api/auth/otp/verify', {
    data: { challengeId: issued.challenge.id, code: issued.delivery.code },
  });
  expect(verified.ok()).toBe(true);
}

test.describe('UI Sprint — Auth (UI-34-01..03)', () => {
  test('distinguishes empty vs short phone, returns focus with aria bindings, handles paste, delivery error, and OTP validation', async ({ page }) => {
    const errors = watchPageErrors(page);
    await page.goto('/login');

    const dialog = page.getByRole('dialog', { name: 'Вход в KAIDA.KZ' });
    await expect(dialog).toBeVisible();

    const phoneInput = dialog.locator('#auth-phone');
    const channelHint = dialog.getByTestId('auth-channel-hint');
    await expect(channelHint).toBeVisible();
    await expect(phoneInput).toHaveAttribute('aria-describedby', /auth-channel-hint/);

    // UI-34-01 & UI-34-02: empty phone error inside .fld, focus returns to #auth-phone, aria-invalid & aria-describedby bound.
    await phoneInput.fill('');
    await dialog.getByRole('button', { name: 'Получить код' }).click();
    const phoneError = dialog.getByTestId('auth-phone-error');
    await expect(phoneError).toHaveText('Введите номер телефона');
    await expect(phoneInput).toBeFocused();
    await expect(phoneInput).toHaveAttribute('aria-invalid', 'true');
    await expect(phoneInput).toHaveAttribute('aria-describedby', /auth-phone-error/);
    expect(await phoneError.evaluate((el) => el.closest('.fld')?.contains(document.getElementById('auth-phone')) ?? false)).toBe(true);

    // UI-34-01: incomplete phone error is distinct from empty phone.
    await phoneInput.fill('+7 700 123');
    await dialog.getByRole('button', { name: 'Получить код' }).click();
    await expect(phoneError).toHaveText('После +7 нужно 10 цифр');
    await expect(phoneInput).toBeFocused();
    await expect(phoneInput).toHaveAttribute('aria-invalid', 'true');

    // UI-34-01: pasting full +7 or 8 number into +7-prefilled field never duplicates +7.
    await phoneInput.fill('+7');
    await phoneInput.evaluate((node) => {
      const data = new DataTransfer();
      data.setData('text/plain', '+7 700 123 45 67');
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(phoneInput).toHaveValue('+7 700 123 45 67');

    await phoneInput.fill('+7');
    await phoneInput.evaluate((node) => {
      const data = new DataTransfer();
      data.setData('text/plain', '8 (700) 123-45-67');
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(phoneInput).toHaveValue('+7 700 123 45 67');

    // UI-34-02: server delivery error stays separate, never marks phone invalid or erases phone value.
    let requestAttempt = 0;
    await page.route('**/api/auth/otp/request', async (route) => {
      requestAttempt += 1;
      if (requestAttempt === 1) {
        await route.fulfill({
          status: 503,
          json: { error: { code: 'AUTH_UNAVAILABLE', message: 'unavailable' } },
        });
        return;
      }
      await route.fulfill({
        status: 201,
        json: {
          challenge: { id: '00000000-0000-4000-8000-000000000341', expiresAt: new Date(Date.now() + 300_000).toISOString() },
          delivery: { mode: 'test', code: '123456' },
          retryAfterSeconds: 60,
        },
      });
    });

    await dialog.getByRole('button', { name: 'Получить код' }).click();
    await expect(dialog.getByTestId('auth-delivery-error')).toBeVisible();
    await expect(phoneInput).toHaveValue('+7 700 123 45 67');
    await expect(phoneInput).not.toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByTestId('auth-phone-error')).toHaveCount(0);

    // UI-34-03: step 2 shows formatted phone, inline «Изменить», OTP validation with focus return, and delivery fallback.
    await dialog.getByRole('button', { name: 'Получить код' }).click();
    await expect(dialog.getByText('Код для +7 700 123 45 67', { exact: true })).toBeVisible();
    await expect(dialog.getByTestId('auth-change-phone-inline')).toHaveText('Изменить');
    await expect(dialog.getByTestId('auth-delivery-fallback')).toBeVisible();

    const otpInput = dialog.locator('#auth-otp');
    await dialog.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(dialog.getByTestId('auth-otp-error')).toHaveText('Введите код из 6 цифр');
    await expect(otpInput).toBeFocused();
    await expect(otpInput).toHaveAttribute('aria-invalid', 'true');
    await expect(otpInput).toHaveAttribute('aria-describedby', 'auth-otp-error');

    await otpInput.fill('123');
    await dialog.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(dialog.getByTestId('auth-otp-error')).toHaveText('Нужны все 6 цифр кода');
    await expect(otpInput).toBeFocused();

    expect(errors.filter((entry) => !entry.includes('status of 503'))).toEqual([]);
  });
});

test.describe('UI Sprint — Legal Documents (§35)', () => {
  test('/privacy and /terms show clean date without stray colon, working TOC anchors below sticky header, and desktop sticky sidebar', async ({ page }, testInfo) => {
    const errors = watchPageErrors(page);

    for (const path of ['/privacy', '/terms'] as const) {
      await page.goto(path);
      const dateMeta = page.getByTestId('legal-effective-date');
      await expect(dateMeta).toHaveText('Редакция от 19.12.2026');
      await expect(dateMeta).not.toContainText('Редакция от:');

      const toc = page.getByTestId('legal-toc');
      await expect(toc).toBeVisible();
      const tocLinks = toc.locator('a[href^="#legal-"]');
      const count = await tocLinks.count();
      expect(count).toBeGreaterThanOrEqual(4);

      // Click a lower section anchor and verify target heading stays below sticky header.
      const targetLink = tocLinks.nth(Math.min(3, count - 1));
      const href = await targetLink.getAttribute('href');
      expect(href).toMatch(/^#legal-(privacy|terms)-/);
      await targetLink.click();

      const targetId = href!.slice(1);
      await expect(page).toHaveURL(new RegExp(`#${targetId}$`));
      const heading = page.locator(`#${targetId}`);
      await expect(heading).toBeVisible();
      await expect.poll(async () => {
        const positions = await page.evaluate((id) => {
          const header = document.querySelector('header');
          const target = document.getElementById(id);
          if (!header || !target) return null;
          const h = header.getBoundingClientRect();
          const t = target.getBoundingClientRect();
          return { belowHeader: t.top >= h.bottom - 2, inViewport: t.top < window.innerHeight };
        }, targetId);
        return positions !== null && positions.belowHeader && positions.inViewport;
      }).toBe(true);

      if (testInfo.project.name === 'desktop') {
        const desktopLayout = await page.evaluate(() => {
          const aside = document.querySelector('[data-testid="legal-toc"]');
          const article = document.querySelector('[data-testid^="legal-doc-"]');
          if (!aside || !article) return null;
          const style = getComputedStyle(aside);
          const aRect = aside.getBoundingClientRect();
          const cRect = article.getBoundingClientRect();
          return { position: style.position, tocRight: aRect.right, articleLeft: cRect.left };
        });
        expect(desktopLayout).not.toBeNull();
        expect(desktopLayout!.position).toBe('sticky');
        expect(desktopLayout!.tocRight).toBeLessThanOrEqual(desktopLayout!.articleLeft + 2);
      }
    }

    expect(errors.filter((entry) => !entry.includes('status of 503'))).toEqual([]);
  });

  test('/privacy and /terms have zero horizontal overflow across 320, 360, 1366, and 1920 viewports', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Full responsive viewport matrix runs once on desktop project.');
    const errors = watchPageErrors(page);

    for (const width of [320, 360, 1366, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ['/privacy', '/terms'] as const) {
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
        expect(overflow, `${path} horizontal overflow at ${width}px`).toBe(0);
      }
    }

    expect(errors.filter((entry) => !entry.includes('status of 503'))).toEqual([]);
  });
});

test.describe('UI Sprint — Operator Clarity (§12, §42)', () => {
  test('/operator shows exact mark-seen pagination scope, consistent takedown with preview, catalog separation, and desktop split', async ({ page }, testInfo) => {
    const errors = watchPageErrors(page);
    await signInOperator(page);

    const cardId = '00000000-0000-4000-8000-000000004201';
    const feedPage: OperatorFeedPage = {
      hasMore: true,
      newCount: 45,
      freeTitleCount: 3,
      seenUntil: null,
      rows: [
        {
          eventId: '00000000-0000-4000-8000-000000004211',
          cardId,
          kind: 'new',
          at: new Date(Date.now() - 10 * 60_000).toISOString(),
          title: 'Мёд липовый домашний',
          packLabel: '500 г',
          price: { amount: '2400', unit: 'шт' },
          pointName: 'Точка Зелёный базар',
          morePoints: 2,
          sellerPhone: '+7 700 ··· 01',
          coverPhotoId: null,
          removal: null,
          inCatalog: false,
          productId: null,
          productName: null,
          catalogDismissed: false,
        },
        {
          eventId: '00000000-0000-4000-8000-000000004212',
          cardId: '00000000-0000-4000-8000-000000004202',
          kind: 'changed',
          at: new Date(Date.now() - 30 * 60_000).toISOString(),
          title: 'Сметана фермерская',
          packLabel: null,
          price: { amount: '1200', unit: 'кг' },
          pointName: 'Точка Тастак',
          morePoints: 0,
          sellerPhone: '+7 700 ··· 02',
          coverPhotoId: null,
          removal: null,
          inCatalog: true,
          productId: '00000000-0000-4000-8000-000000004299',
          productName: 'Сметана',
          catalogDismissed: false,
        },
      ],
    };

    const cardView: OperatorCardView = {
      cardId,
      title: 'Мёд липовый домашний',
      packLabel: '500 г',
      sellerComment: 'Свежий сбор',
      photoIds: [],
      sellerPhone: '+7 700 ··· 01',
      points: [
        { offerId: '00000000-0000-4000-8000-000000004231', name: 'Точка Зелёный базар', addressText: 'ул. Жибек Жолы 53', price: { amount: '2400', unit: 'шт' }, active: true },
        { offerId: '00000000-0000-4000-8000-000000004232', name: 'Точка Тастак', addressText: 'ул. Толе би 266', price: { amount: '2400', unit: 'шт' }, active: true },
        { offerId: '00000000-0000-4000-8000-000000004233', name: 'Точка Орбита', addressText: 'мкр. Орбита 2', price: { amount: '2500', unit: 'шт' }, active: true },
      ],
      removal: null,
      inCatalog: false,
      productId: null,
      productName: null,
      catalogDismissed: false,
    };

    await page.route('**/api/operator/feed?*', (route) => route.fulfill({ json: feedPage }));
    await page.route(`**/api/operator/cards/${cardId}`, (route) => route.fulfill({ json: { card: cardView } }));
    await page.route('**/api/operator/catalog/search?*', (route) =>
      route.fulfill({ json: { products: [{ id: '00000000-0000-4000-8000-000000004288', name: 'Мёд липовый' }] } }),
    );
    await page.route('**/api/operator/catalog/categories', (route) =>
      route.fulfill({ json: { categories: [{ code: 'honey', labelRu: 'Мёд и сладости' }] } }),
    );

    await page.goto('/operator');

    // Exact pagination scope on mark-seen (never ambiguous «Отметить всё просмотренным»).
    const seenBox = page.getByTestId('operator-mark-seen-box');
    await expect(seenBox).toContainText('Загружено 2 из 45 новых карточек');
    const markSeenBtn = page.getByTestId('operator-mark-seen');
    await expect(markSeenBtn).toHaveText('Отметить просмотренными (2 из 45 на экране, всего 45)');
    await expect(markSeenBtn).toHaveAttribute('aria-describedby', 'operator-mark-seen-scope');

    // Open card detail and check desktop split layout + catalog separation + consistent takedown action.
    const row = page.getByTestId(`operator-row-${cardId}`);
    await expect(row.getByRole('button', { name: 'Снять с витрины' })).toBeVisible();
    await row.getByRole('button', { name: /Мёд липовый домашний/ }).click();

    const catalog = page.getByTestId('operator-catalog');
    await expect(catalog.getByTestId('operator-catalog-link-group')).toBeVisible();
    await expect(catalog.getByTestId('operator-catalog-create-group')).toBeVisible();

    if (testInfo.project.name === 'desktop') {
      const splitCoords = await page.evaluate(() => {
        const feed = document.querySelector('[data-testid="operator-split-layout"] main');
        const detail = document.querySelector('[data-testid="operator-detail-pane"]');
        if (!feed || !detail) return null;
        return { feedRight: feed.getBoundingClientRect().right, detailLeft: detail.getBoundingClientRect().left };
      });
      expect(splitCoords).not.toBeNull();
      expect(splitCoords!.feedRight).toBeLessThanOrEqual(splitCoords!.detailLeft + 2);
    }

    // Link existing shows matched product & explicit preview without creating duplicate.
    await catalog.getByTestId('operator-catalog-link-toggle').click();
    await catalog.getByRole('searchbox', { name: 'Найти товар в каталоге' }).fill('мёд');
    await expect(catalog.getByTestId('catalog-link-preview-00000000-0000-4000-8000-000000004288')).toContainText('Дубликат не создаётся');

    // Create new uses plain «Варианты названия · через запятую» (not technical «Алиасы»).
    await catalog.getByTestId('operator-catalog-create-toggle').click();
    await expect(catalog.getByRole('textbox', { name: /Варианты названия · через запятую/ })).toBeVisible();
    await expect(catalog.getByText(/Алиасы через запятую/)).toHaveCount(0);

    // Detail view uses consistent destructive «Снять с витрины» and final confirmation shows points count & seller preview.
    const detailRemoveBtn = page.getByTestId('operator-detail-remove');
    await expect(detailRemoveBtn).toHaveText('Снять с витрины');
    await detailRemoveBtn.click();

    await expect(page.getByTestId('removal-points-count')).toContainText('3 точки');
    await page.getByRole('radio', { name: 'Фото не соответствует товару' }).check();
    await page.getByRole('textbox', { name: /Комментарий продавцу/ }).fill('На фото другая банка');
    const preview = page.getByTestId('removal-seller-preview');
    await expect(preview).toContainText('Снято оператором · Фото не соответствует товару');
    await expect(preview).toContainText('Комментарий продавцу: На фото другая банка');
    await expect(preview).toContainText('Затронуто точек: 3 точки');

    expect(errors.filter((entry) => !entry.includes('status of 503'))).toEqual([]);
  });

  test('/operator/reports shows stable «При жалобе» vs «Сейчас» headers, recipient-labeled PII notes, and separated rating exclusion', async ({ page }) => {
    const errors = watchPageErrors(page);
    await signInOperator(page);

    const reportId = '00000000-0000-4000-8000-000000004301';
    const snapshotEvidence: ReportEvidence = {
      cardId: '00000000-0000-4000-8000-000000004311',
      offerId: '00000000-0000-4000-8000-000000004321',
      locale: 'ru',
      version: 'a'.repeat(64),
      title: 'Яблоки апорт',
      pack: null,
      originalComment: 'Сладкие',
      displayedComment: 'Сладкие',
      photoIds: [],
      points: [{
        offerId: '00000000-0000-4000-8000-000000004321',
        locationId: '00000000-0000-4000-8000-000000004331',
        name: 'Точка Апорт',
        address: 'ул. Гоголя 15',
        amount: '950',
        currency: 'KZT',
        basis: 'кг',
      }],
    };
    const liveEvidence: ReportEvidence = {
      ...snapshotEvidence,
      version: 'b'.repeat(64),
      points: [{ ...snapshotEvidence.points[0]!, amount: '1150' }],
    };

    const reportPage: ReportPage = {
      openCount: 1,
      hasMore: false,
      rows: [{
        id: reportId,
        at: new Date(Date.now() - 2 * 3600_000).toISOString(),
        reason: 'price_mismatch',
        isVerified: true,
        evidence: snapshotEvidence,
        closedAt: null,
        disposition: null,
        disputed: true,
      }],
    };

    const reportDetail: OperatorReport = {
      id: reportId,
      at: new Date(Date.now() - 2 * 3600_000).toISOString(),
      reason: 'price_mismatch',
      text: 'На прилавке 1150 тг вместо 950 тг',
      photoId: null,
      isVerified: true,
      evidence: snapshotEvidence,
      current: {
        evidence: liveEvidence,
        available: true,
        token: 'c'.repeat(64),
        removal: null,
      },
      closedAt: null,
      disposition: null,
      rationale: null,
      moderationId: null,
      laterCardEvent: null,
      sellerReply: {
        kind: 'disagree',
        comment: 'Цену уже обновил',
        at: new Date(Date.now() - 3600_000).toISOString(),
      },
      rating: { countable: true, excluded: false, visitSignal: true },
    };

    await page.route('**/api/operator/reports?*', (route) => route.fulfill({ json: reportPage }));
    await page.route(`**/api/operator/reports/${reportId}`, (route) => route.fulfill({ json: { report: reportDetail } }));

    await page.goto('/operator/reports');
    await page.getByRole('button', { name: 'Рассмотреть' }).click();

    // Stable «При жалобе» and «Сейчас» comparison regions.
    const compare = page.getByTestId('report-compare');
    await expect(compare.getByRole('region', { name: 'При жалобе' })).toContainText('950');
    await expect(compare.getByRole('region', { name: 'Сейчас' })).toContainText(/1\s*150/);

    // Recipient-labeled seller comment with PII prohibition bound via aria-describedby.
    await page.getByRole('radio', { name: /Снять карточку/ }).check();
    const sellerComment = page.getByLabel('Пояснение для продавца · необязательно');
    await expect(sellerComment).toBeVisible();
    await expect(sellerComment).toHaveAttribute('aria-describedby', 'seller-report-comment-hint');
    await expect(page.locator('#seller-report-comment-hint')).toContainText('Не включайте имя, телефон и другие личные данные покупателя');

    // Recipient-labeled internal note with PII prohibition bound via aria-describedby.
    await page.getByRole('radio', { name: /Без снятия/ }).check();
    const internalNote = page.getByLabel('Внутренняя заметка (только для оператора)');
    await expect(internalNote).toBeVisible();
    await expect(internalNote).toHaveAttribute('aria-describedby', /report-rationale-hint/);
    await expect(page.locator('#report-rationale-hint')).toContainText('Видно только операторам');

    // Rating exclusion is clearly separated from card action, explains what changes vs unchanged, and restores focus.
    const excludeTrigger = page.getByTestId('report-exclude');
    await excludeTrigger.click();
    const impact = page.getByTestId('report-exclude-impact');
    await expect(impact).toContainText('Что изменится:');
    await expect(impact).toContainText('Что останется без изменений:');

    const excludeInput = page.locator('#report-rating-rationale');
    await expect(excludeInput).toBeFocused();
    await expect(excludeInput).toHaveAttribute('aria-describedby', /report-rating-rationale-hint/);

    await page.getByTestId('report-exclude-confirm').click();
    await expect(excludeInput).toBeFocused();
    await expect(excludeInput).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#report-rating-rationale-error')).toBeVisible();

    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(excludeTrigger).toBeFocused();

    expect(errors.filter((entry) => !entry.includes('status of 503'))).toEqual([]);
  });
});
