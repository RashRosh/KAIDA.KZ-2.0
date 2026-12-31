import { expect, test, type Page } from '@playwright/test';

// E8 (docs/slices/design-seller-more-batch-text/SLICE_CONTRACT.md): SellerMore (/seller/more),
// SellerBatchChangeSetCreate (/seller/batch), SellerTextInput (/seller/text-input), and
// SellerTextInputReview + SellerTextHeld + SellerTextAvailability (/seller/text-input/review)
// in the new seller cabinet design (mobile RU, 360 px & 320 px + 200%).

const id = (n: number) => `e8000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const point1 = {
  id: id(101),
  name: 'Павильон 12 · Зелёный базар',
  addressText: 'ул. Жибек Жолы, 53',
  type: 'market' as const,
  geo: { latitude: 43.2641, longitude: 76.9532 },
};

const inputId = id(701);

const sampleReview = {
  inputId,
  status: 'succeeded',
  parser: 'fake',
  locationId: point1.id,
  publishedDrafts: 0,
  deletedDrafts: 0,
  unavailableDrafts: 0,
  pendingChangeSetIds: [],
  pricePendingChangeSetIds: [],
  drafts: [
    {
      id: id(711),
      payload: {
        title: 'Огурцы тепличные',
        price: '950',
        unit: { code: 'kg' },
        points: [{ locationId: point1.id, ownPrice: null }],
        sellerComment: 'Свежие, хрустящие',
      },
    },
  ],
  priceChoices: [],
  draftNotes: [],
  uncertain: [],
  held: [
    {
      index: 0,
      quote: 'Яблоки Апорт 1250 тг/кг',
      outcome: 'differs',
      linePrice: '1250',
      priceChoices: null,
      possiblyMerged: false,
      mergedFragments: null,
      draftId: null,
      priceProposal: null,
      candidates: [
        {
          offerId: id(201),
          cardId: id(301),
          title: 'Яблоки Апорт отборные',
          packLabel: null,
          status: 'live',
          price: { amount: '1200', unit: 'кг' },
          priceEligible: true,
          returnEligible: false,
          blocked: null,
          differences: [{ kind: 'price', current: '1200', proposed: '1250' }],
        },
      ],
    },
  ],
  availability: [
    {
      index: 0,
      label: 'помидоров нет',
      sourceQuote: 'помидоров сегодня нет',
      variant: { state: 'exact', words: null },
      others: [],
      candidates: [
        {
          offerId: id(202),
          title: 'Помидоры розовые',
          packLabel: null,
          status: 'live',
          price: { amount: '1450', unit: 'кг' },
          selectable: true,
          blocked: null,
        },
      ],
    },
  ],
  skipped: [],
  notices: [],
};

async function mockSellerE8(page: Page) {
  await page.route('**/api/auth/me*', (route) =>
    route.fulfill({ json: { authenticated: true, user: { id: id(900), phone: '+77011112233', role: 'seller' } } }),
  );
  await page.route('**/api/seller/me*', (route) =>
    route.fulfill({ json: { seller: { id: id(900), displayName: 'Айгерим К.', locations: [point1] } } }),
  );
  await page.route('**/api/seller/offers*', (route) =>
    route.fulfill({ json: { offers: [] } }),
  );
  await page.route('**/api/push/public-key*', (route) =>
    route.fulfill({ json: { publicKey: null } }),
  );
  await page.route(`**/api/seller/text-input/${inputId}*`, (route) =>
    route.fulfill({ json: { submission: sampleReview } }),
  );
}

async function assertNoClipping(page: Page) {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`page overflow: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    const roots = [document.querySelector('header.bar'), document.querySelector('main'), document.querySelector('.foot')].filter(Boolean) as Element[];
    for (const root of roots) {
      for (const el of root.querySelectorAll('h1, h2, h3, p, button, a, label, span')) {
        if (el.classList.contains('vh')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > window.innerWidth + 1) {
          problems.push(`right edge overflow on ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}"): ${rect.right} > ${window.innerWidth}`);
        }
        const style = getComputedStyle(el);
        const clips = style.overflowX === 'hidden' || style.overflow === 'hidden';
        if (clips && el.scrollWidth > el.clientWidth + 1) {
          problems.push(`clipped text on ${el.tagName} ("${el.textContent?.trim().slice(0, 30)}"): ${el.scrollWidth} > ${el.clientWidth}`);
        }
      }
    }
    return problems;
  });
  expect(issues).toEqual([]);
}

async function capture(page: Page, info: { outputPath: (name: string) => string }, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({
    content: '.kaida.kaida-app>.ph{height:auto!important;min-height:100dvh}.kaida.kaida-app>.ph>main.body{overflow:visible!important;flex:none}',
  });
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: 'disabled' });
}

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'E8 UI acceptance is mobile RU (§18.5).');
  await page.setViewportSize({ width: 360, height: 800 });
});

test('E8 SellerMore (/seller/more) and SellerBatch (/seller/batch): action rows >= 52 px, CTA >= 52 px, passes 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSellerE8(page);

  await page.goto('/seller/more');
  await expect(page.getByText('Добавить списком', { exact: true })).toHaveCount(0);
  const action = page.getByTestId('seller-more-buyer-mode');
  await expect(action).toBeVisible();
  await expect(action).toContainText('Режим покупателя');
  const rowH = await action.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(rowH)).toBeGreaterThanOrEqual(52);
  await assertNoClipping(page);
  await capture(page, info, 'e8-more-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e8-more-320-200pct');

  // Batch screen
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/seller/batch');
  await expect(page.getByTestId('batch-item-0')).toBeVisible();
  const reviewBtn = page.getByRole('button', { name: 'Проверить и подтвердить' });
  const reviewH = await reviewBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(reviewH)).toBeGreaterThanOrEqual(52);
  await assertNoClipping(page);
  await capture(page, info, 'e8-batch-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e8-batch-320-200pct');
});

test('E8 SellerTextInput (/seller/text-input) and Review (/seller/text-input/review): cards, badges, 44/52 px targets at 360 px + 320 px 200%', async ({ page }, info) => {
  await mockSellerE8(page);

  await page.goto('/seller/text-input');
  await expect(page.getByTestId('text-input-target')).toBeVisible();
  const submitBtn = page.getByRole('button', { name: 'Разобрать в черновики' });
  const submitH = await submitBtn.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(submitH)).toBeGreaterThanOrEqual(52);
  await assertNoClipping(page);
  await capture(page, info, 'e8-text-input-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e8-text-input-320-200pct');

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/seller/text-input/review?input=${inputId}`);
  await expect(page.getByTestId('text-input-review')).toBeVisible();
  await expect(page.getByTestId('held-block')).toBeVisible();
  await expect(page.getByTestId('availability-block')).toBeVisible();

  const openLink = page.getByRole('link', { name: 'Открыть' }).first();
  const openH = await openLink.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(openH)).toBeGreaterThanOrEqual(44);

  const proposalSubmit = page.getByTestId('text-proposal-submit');
  const proposalH = await proposalSubmit.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.round(proposalH)).toBeGreaterThanOrEqual(52);

  await assertNoClipping(page);
  await capture(page, info, 'e8-text-review-360');

  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html{font-size:32px!important}' });
  await assertNoClipping(page);
  await capture(page, info, 'e8-text-review-320-200pct');
});
