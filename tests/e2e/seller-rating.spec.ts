import { expect, test, type Page } from '@playwright/test';
import type { SellerComplaintsView, OperatorRatingFlag } from '../../src/modules/seller-rating/contracts/seller-rating.contract';
import type { OperatorReport, ReportPage, ReportEvidence } from '../../src/modules/moderation/contracts/report.contract';

// seller-rating slice 2a (docs/slices/seller-rating): seller «Жалобы покупателей» with a reply, the S01 task, and the
// operator's dispute badge, seller reply, «Не учитывать в рейтинге» and the «Рейтинг» tab. Data comes from mocked APIs;
// counting, privacy and storage are proven by tests/integration/seller-rating.test.ts.

const id = (n: number) => `e2a00000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const point = { id: id(101), name: 'Павильон 12, ряд 3', addressText: 'ул. Рыскулова, 58', type: 'market', geo: null };
const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

const view = (awaitingReplied = false): SellerComplaintsView => ({
  rating: { count: 7, matchedCount: 6, sharePercent: 89, shown: true },
  awaitingCount: awaitingReplied ? 1 : 2,
  complaints: [
    { id: id(1), cardId: id(201), at: hours(-3), reason: 'out_of_stock', title: 'Помидоры розовые тепличные, высший сорт', locationName: point.name, deadline: hours(69),
      state: awaitingReplied ? 'replied' : 'awaiting', reply: awaitingReplied ? { kind: 'disagree', at: hours(0) } : null, awaitingOperator: awaitingReplied, autoRejected: false, counted: false },
    { id: id(2), cardId: id(202), at: hours(-20), reason: 'price_mismatch', title: 'Огурцы', locationName: point.name, deadline: hours(52),
      state: 'awaiting', reply: null, awaitingOperator: false, autoRejected: false, counted: false },
    { id: id(3), cardId: id(203), at: hours(-100), reason: 'photo_mismatch', title: 'Картофель молодой', locationName: point.name, deadline: hours(-28),
      state: 'replied', reply: { kind: 'fixed', at: hours(-90) }, awaitingOperator: false, autoRejected: false, counted: true },
    { id: id(4), cardId: id(204), at: hours(-120), reason: 'point_closed', title: 'Яблоки апорт', locationName: point.name, deadline: hours(-48),
      state: 'expired', reply: null, awaitingOperator: false, autoRejected: false, counted: true },
    { id: id(5), cardId: null, at: hours(-140), reason: 'other', title: 'Морковь', locationName: point.name, deadline: hours(-68),
      state: 'replied', reply: { kind: 'disagree', at: hours(-130) }, awaitingOperator: false, autoRejected: true, counted: false },
  ],
  checkCards: 3,
});

async function capture(page: Page, info: { outputPath: (name: string) => string }, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>main.body{overflow:visible!important;flex:none}' });
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: 'disabled' });
}

async function assertNoClipping(page: Page, scope: string) {
  const issues = await page.evaluate((selector) => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) problems.push(`page overflow ${document.documentElement.scrollWidth}`);
    const root = document.querySelector(selector);
    if (!root) return ['scope missing'];
    for (const el of root.querySelectorAll('h2, p, b, button, a, label, span, li')) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0) continue;
      if (rect.right > window.innerWidth + 1) problems.push(`overflow ${el.tagName} "${el.textContent?.slice(0, 30)}"`);
      if (el.scrollWidth > el.clientWidth + 1) problems.push(`clipped ${el.tagName} "${el.textContent?.slice(0, 30)}"`);
    }
    for (const el of root.querySelectorAll('button, a.btn, textarea')) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && Math.round(rect.height) < 44) problems.push(`target ${Math.round(rect.height)}px "${el.textContent?.slice(0, 30)}"`);
    }
    return problems;
  }, scope);
  expect(issues).toEqual([]);
}

test.use({ deviceScaleFactor: 2 });
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Seller rating 2a acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('seller sees complaints without buyer identity, replies «Не согласен», and the layout holds at 360 px and 320 px + 200%', async ({ page }, info) => {
  let replied = false;
  let sent: unknown = null;
  await page.route('**/api/seller/complaints', (route) => route.fulfill({ json: view(replied) }));
  await page.route(`**/api/seller/complaints/${id(1)}/reply`, async (route) => {
    sent = route.request().postDataJSON();
    replied = true;
    await route.fulfill({ json: { reply: 'disagree', at: hours(0), duplicate: false } });
  });
  await page.goto('/seller/complaints');
  const screen = page.getByTestId('seller-complaints');
  await expect(screen.getByTestId('seller-rating-value')).toHaveText('Всё совпало у 89% покупателей · оценок: 7');
  await expect(screen.getByText('Покупатели видят рейтинг на странице товара и витрине точки. Учитываются ответы с подтверждённого номера за 180 дней.')).toBeVisible();
  await expect(screen.getByText('Ждут ответа · 2')).toBeVisible();
  await expect(screen.getByText('Покупатель вам не виден. Его комментарий читает только оператор ASTAP.')).toBeVisible();
  await expect(page.getByTestId(`complaint-${id(3)}`)).toContainText('Вы ответили: исправил карточку · учтена в рейтинге');
  await expect(page.getByTestId(`complaint-${id(4)}`)).toContainText('Срок ответа истёк · учтена в рейтинге');
  await expect(page.getByTestId(`complaint-${id(5)}`)).toContainText('Вы ответили: не согласен · не учтена в рейтинге');
  await expect(page.getByTestId('complaints-check-cards')).toContainText('За 30 дней учтено жалоб: 3.');
  await assertNoClipping(page, '[data-testid="seller-complaints"]');
  await capture(page, info, 'complaints-list-360');

  const first = page.getByTestId(`complaint-${id(1)}`);
  await first.getByTestId('complaint-disagree').click();
  await expect(first).toContainText('Жалобу проверит оператор.');
  await first.getByLabel('Комментарий для оператора · необязательно').fill('Товар был на прилавке весь день');
  await assertNoClipping(page, '[data-testid="seller-complaints"]');
  await capture(page, info, 'complaints-reply-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page, '[data-testid="seller-complaints"]');
  await capture(page, info, 'complaints-reply-320-200pct');

  await first.getByTestId('complaint-send').click();
  await expect(first).toContainText('Вы ответили: не согласен · ждёт решения оператора');
  expect(sent).toEqual({ reply: 'disagree', comment: 'Товар был на прилавке весь день' });
  await expect(screen.getByText('Ждут ответа · 1')).toBeVisible();
});

test('S01 shows the complaints task that opens the complaints screen', async ({ page }, info) => {
  await page.route('**/api/seller/me?*', (route) => route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point] } } }));
  await page.route('**/api/seller/offers?*', (route) => route.fulfill({ json: { offers: [] } }));
  await page.route('**/api/seller/drafts', (route) => route.fulfill({ json: { drafts: [] } }));
  await page.route('**/api/seller/feedback-summary', (route) => route.fulfill({ json: { summary: {
    periodDays: 7, generatedAt: hours(0), trackingActive: true,
    points: [{ locationId: point.id, locationName: point.name, routes: 4, contacts: { total: 3, phone: 2, whatsapp: 1, telegram: 0 }, matched: 2, problems: 2 }],
  } } }));
  await page.route('**/api/seller/complaints', (route) => route.fulfill({ json: view() }));
  await page.goto('/seller');
  const task = page.getByTestId('complaints-task');
  await expect(task).toContainText('Жалобы покупателей');
  await expect(task).toContainText('Ждут ответа: 2');
  await expect(task.getByTestId('complaints-task-open')).toHaveAttribute('href', '/seller/complaints');
  await expect(task.getByTestId('complaints-task-open')).toHaveAttribute('aria-label', 'Ответить');
  const openBox = await task.getByTestId('complaints-task-open').boundingBox();
  expect(Math.round(openBox!.width)).toBeGreaterThanOrEqual(44);
  await capture(page, info, 'complaints-task-s01-360');
});

const evidence: ReportEvidence = {
  cardId: id(501), offerId: id(601), locale: 'ru', version: 'a'.repeat(64), title: 'Помидоры розовые тепличные', pack: null,
  originalComment: null, displayedComment: null, photoIds: [],
  points: [{ offerId: id(601), locationId: point.id, name: point.name, address: point.addressText, amount: '1450', currency: 'KZT', basis: 'кг' }],
};

async function signInOperator(page: Page) {
  const issued = await (await page.request.post('/api/auth/otp/request', { data: { phone: '+77000992503' } })).json();
  expect((await page.request.post('/api/auth/otp/verify', { data: { challengeId: issued.challenge.id, code: issued.delivery.code } })).ok()).toBe(true);
}

test('operator sees disputes first with the seller reply, can exclude an answer, and resolves rating records', async ({ page }, info) => {
  await signInOperator(page);
  const page1: ReportPage = { openCount: 2, hasMore: false, rows: [
    { id: id(11), at: hours(-30), reason: 'out_of_stock', isVerified: true, evidence, closedAt: null, disposition: null, disputed: true },
    { id: id(12), at: hours(-50), reason: 'price_mismatch', isVerified: false, evidence, closedAt: null, disposition: null, disputed: false },
  ] };
  let excluded = false;
  const report = (): OperatorReport => ({
    id: id(11), at: hours(-30), reason: 'out_of_stock', text: 'Пришёл в 10 утра, товара не было', photoId: null, isVerified: true, evidence,
    current: { evidence, available: true, token: 'b'.repeat(64), removal: null }, closedAt: null, disposition: null, rationale: null, moderationId: null,
    laterCardEvent: null, sellerReply: { kind: 'disagree', comment: 'Товар был на прилавке весь день', at: hours(-20) },
    rating: { countable: true, excluded, visitSignal: true },
  });
  let flags: OperatorRatingFlag[] = [
    { sellerId: id(900), sellerName: 'Айгерим К.', kind: 'burst', at: hours(-2), complaints: 1, rating: { count: 4, matchedCount: 4, sharePercent: null, shown: false },
      held: [1, 2, 3, 4, 5].map((n) => ({ id: id(700 + n), at: hours(-2 - n / 10), outcome: 'matched' as const, serverVisitSignal: n % 2 === 0, newAccount: n > 3 })) },
    { sellerId: id(901), sellerName: 'Мясной ряд Бекжан', kind: 'complaints', at: hours(-5), complaints: 5, rating: { count: 9, matchedCount: 6, sharePercent: 64, shown: true }, held: [] },
  ];
  await page.route('**/api/operator/reports?*', (route) => route.fulfill({ json: page1 }));
  await page.route(`**/api/operator/reports/${id(11)}`, (route) => route.fulfill({ json: { report: report() } }));
  await page.route(`**/api/operator/reports/${id(11)}/rating-exclusion`, async (route) => { excluded = true; await route.fulfill({ json: { report: report() } }); });
  await page.route('**/api/operator/rating-flags', async (route) => {
    if (route.request().method() === 'POST') flags = flags.filter((f) => f.kind !== (route.request().postDataJSON() as { kind: string }).kind);
    await route.fulfill({ json: { flags } });
  });

  await page.goto('/operator/reports');
  const firstRow = page.getByRole('article').first();
  await expect(firstRow.getByTestId('report-disputed-badge')).toHaveText('Спор продавца');
  await expect(page.getByText('Сначала споры продавцов, затем самые ранние')).toBeVisible();
  await capture(page, info, 'operator-queue-360');

  await firstRow.getByRole('button', { name: 'Рассмотреть' }).click();
  await expect(page.getByTestId('report-seller-reply')).toContainText('Не согласен');
  await expect(page.getByTestId('report-seller-reply')).toContainText('Товар был на прилавке весь день');
  await expect(page.getByTestId('report-rating')).toContainText('не учитывается, пока вы не примете решение');
  await expect(page.getByRole('region', { name: 'Сейчас' })).toContainText('не менялась после жалобы');
  await capture(page, info, 'operator-report-360');
  await page.getByRole('radio', { name: /^Без снятия/ }).check();
  await expect(page.getByRole('region', { name: 'Решение' })).toContainText('Жалоба не учтётся в рейтинге.');
  await expect(page.getByRole('button', { name: 'Подтвердить и закрыть жалобу' })).toBeEnabled();
  await capture(page, info, 'operator-report-decision-360');
  await page.getByTestId('report-exclude').click();
  await page.getByLabel('Внутренняя заметка (только для оператора)').fill('Покупатель ошибся точкой');
  await capture(page, info, 'operator-report-exclude-360');
  await page.getByTestId('report-exclude-confirm').click();
  await expect(page.getByTestId('report-rating')).toContainText('не учитывается — исключена оператором');

  await page.goto('/operator/reports');
  await page.getByTestId('operator-rating-tab').click();
  await expect(page.getByTestId('rating-flag-burst')).toContainText('Повторная накрутка');
  await expect(page.getByTestId('rating-flag-complaints')).toContainText('Много жалоб');
  await expect(page.getByTestId('rating-flag-complaints')).toContainText('Всё совпало у 64% · оценок: 9');
  await expect(page.getByTestId('rating-flag-advice')).toContainText('Совет системы: не учитывать. 4 из 5');
  await assertNoClipping(page, 'main');
  await capture(page, info, 'operator-rating-tab-360');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await capture(page, info, 'operator-rating-tab-320-200pct');
  await page.getByTestId('rating-flag-count').click();
  await expect(page.getByTestId('rating-flag-burst')).toHaveCount(0);
});
