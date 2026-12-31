import { expect, test, type Page } from '@playwright/test';
import { seedIds } from '../../src/db/seed';
import { templateOpeningHours } from '../../src/modules/locations/hours/opening-hours';
import type { SearchOffer } from '../../src/modules/search/contracts/search.contract';
import { setLocaleCookie } from './buyer-helpers';

const id = (n: number) => `c9000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const mockOffer = (
  n: number,
  name: string,
  amount: string,
  unit: string,
  minutes: number,
  distanceMeters?: number,
): SearchOffer => ({
  id: id(n),
  product: { id: id(100 + n), name },
  seller: { id: id(200 + n), displayName: `Продавец ${n}` },
  location: {
    id: id(300 + n),
    name: `Точка ${n}`,
    addressText: `ул. Тестовая, ${n}`,
    openingHours: templateOpeningHours(),
    contacts: { phoneE164: '+77000000001' },
  },
  price: { amount, currency: 'KZT', unit },
  sellerComment: null,
  routeAvailable: true,
  actuality: { days: Math.floor(minutes / 1440), ageing: minutes >= 2880 },
  lastConfirmedAt: ago(minutes),
  ...(distanceMeters !== undefined ? { distanceMeters } : {}),
});

async function mockGeolocation(page: Page, mode: 'grant' | 'deny') {
  await page.addInitScript((behavior) => {
    Object.defineProperty(window, '__sprintGeoCalls', { value: 0, writable: true, configurable: true });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition(success: PositionCallback, error?: PositionErrorCallback) {
          (window as unknown as { __sprintGeoCalls: number }).__sprintGeoCalls += 1;
          if (behavior === 'deny') {
            error?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
            return;
          }
          success({
            coords: {
              latitude: 43.238949,
              longitude: 76.889709,
              accuracy: 10,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
              toJSON: () => ({}),
            },
            timestamp: Date.now(),
            toJSON: () => ({}),
          } as GeolocationPosition);
        },
      },
    });
  }, mode);
}

const geoCalls = (page: Page) => page.evaluate(() => (window as unknown as { __sprintGeoCalls: number }).__sprintGeoCalls ?? 0);

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow, `horizontal overflow on ${label}`).toBe(false);
}

test.describe('UI Sprint — Buyer (UI-24..UI-33, §35..§38)', () => {
  test('UI-24-01/03: welcome demo badge is honest, early tap searches cleanly, reduced-motion + locale switch leave no stuck overlay', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Explicit viewport test.');
    await page.setViewportSize({ width: 390, height: 844 });

    // Reduced-motion + RU demo honesty (clear kaida_intro_seen cookie so /welcome renders first-entry screen)
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.context().clearCookies({ name: 'kaida_intro_seen' });
    await page.goto('/welcome');
    const demo = page.getByTestId('welcome-demo-card');
    await expect(demo).toBeVisible();
    await expect(demo.getByTestId('welcome-demo-badge')).toHaveText('Пример предложения');
    await expect(demo).not.toContainText('15 мин');
    await expect(demo.locator('a[href^="tel:"], a[href*="wa.me"]')).toHaveCount(0);

    // Locale switch to KK keeps welcome clean with KK demo badge and no stuck overlay
    await page.getByRole('button', { name: 'Қазақша', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
    await expect(demo.getByTestId('welcome-demo-badge')).toHaveText('Ұсыныс үлгісі');
    await page.getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

    // Early tap into search before animation completes works cleanly
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/welcome');
    const searchInput = page.getByRole('searchbox').first();
    await searchInput.click();
    await searchInput.fill('Баранина');
    await searchInput.press('Enter');
    await expect(page).toHaveURL(/\/\?q=/);
    await expect(page.getByRole('article').first()).toBeVisible();
  });

  test('UI-25/26/27/28: live examples, clear+abort, compact submit arrow, typo suggestion, zero states, retry, 1-result sort hide, mixed-unit «По сумме»', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Explicit viewport test.');
    await page.setViewportSize({ width: 390, height: 844 });

    // UI-25-01/02: when 0 active examples exist, popular pills are hidden cleanly
    await page.route('**/api/search/examples*', (route) => route.fulfill({ json: { examples: [] } }));
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Что ищете?' })).toBeVisible();
    await expect(page.getByTestId('search-live-examples')).toHaveCount(0);
    await page.unroute('**/api/search/examples*');

    // Live examples from server appear under «Примеры поиска» and never overwrite typed query on locale switch
    await page.goto('/');
    await expect(page.getByTestId('search-live-examples')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Примеры поиска' }).getByRole('button').first()).toBeVisible();

    const field = page.getByRole('searchbox', { name: 'Какой товар ищете?' });

    // UI-26-01 & UI-28-01: Clear (×) resets results, URL, sort, lastSearch, keeps focus, and ignores stale in-flight response;
    // return an isolated 1-offer payload for «Баранина» so parallel DB fixtures never affect the 1-result sort-hide check.
    let releaseStale: () => void = () => {};
    let holdFirst = true;
    await page.route((url) => url.pathname === '/api/search', async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q');
      if (q === 'Баранина') {
        await route.fulfill({
          json: {
            query: 'Баранина',
            resolvedProduct: { id: seedIds.lambProduct, name: 'Баранина' },
            offers: [mockOffer(2, 'Баранина', '4200', 'кг', 20)],
          },
        });
        return;
      }
      if (holdFirst && q === 'мёд') {
        holdFirst = false;
        await new Promise<void>((resolve) => { releaseStale = resolve; });
        await route.fulfill({ json: { query: 'мёд', resolvedProduct: null, offers: [mockOffer(1, 'Мёд горный', '3200', 'кг', 30)] } });
        return;
      }
      await route.continue();
    });

    await field.fill('Баранина');
    await field.press('Enter');
    await expect(page.getByRole('article').first()).toBeVisible();
    // UI-28-01: single result hides sort dropdown and offers standalone «Узнать расстояние»
    await expect(page.getByRole('button', { name: /^Порядок результатов:/ })).toHaveCount(0);
    await expect(page.getByTestId('single-result-distance-button')).toBeVisible();
    await expect(page.getByTestId('single-result-distance-button')).toHaveText('Узнать расстояние');

    // UI-26-02: editing text in compact bar reveals submit arrow when input differs from last submitted query
    await field.fill('мёд');
    const compactSubmit = page.getByTestId('compact-search-submit');
    await expect(compactSubmit).toBeVisible();
    await compactSubmit.click();
    // While in-flight, click clear (×) -> resets view and aborts/ignores stale response
    await page.getByRole('button', { name: 'Очистить', exact: true }).click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('article')).toHaveCount(0);
    releaseStale();
    await page.waitForTimeout(150);
    await expect(page.getByRole('article')).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    // UI-26-03: explicit clickable typo suggestion without silently replacing user query
    await page.route('**/api/search?*', (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('q') === 'баранена') {
        return route.fulfill({
          json: {
            query: 'баранена',
            resolvedProduct: null,
            offers: [],
            suggestion: { productId: seedIds.lambProduct, query: 'Баранина' },
          },
        });
      }
      return route.continue();
    });
    await field.fill('баранена');
    await field.press('Enter');
    await expect(field).toHaveValue('баранена');
    const didYouMean = page.getByTestId('search-did-you-mean');
    await expect(didYouMean).toBeVisible();
    await expect(didYouMean).toHaveText('Возможно, Баранина?');
    await didYouMean.click();
    await expect(page.getByRole('article').first()).toBeVisible();
    await page.unroute('**/api/search?*');

    // UI-27-01 & UI-27-02: Known zero vs Unknown zero
    await field.fill('Тунец');
    await field.press('Enter');
    await expect(page.getByRole('status')).toContainText('Тунец сейчас не предлагают');
    await expect(page.getByRole('link', { name: 'Другие товары рядом' })).toHaveAttribute('href', '/nearby');
    await expect(page.getByRole('button', { name: 'Изменить запрос' })).toBeVisible();

    await field.fill('единорог');
    await field.press('Enter');
    await expect(page.getByRole('status')).toContainText('Не нашли такой товар');
    await expect(page.getByRole('status')).toContainText('Проверьте написание или введите одно слово.');
    await page.getByRole('button', { name: 'Исправить запрос' }).click();
    await expect(field).toBeFocused();

    // UI-27-03: Network error shows distinct alert + Retry preserving query
    let failSearch = true;
    await page.route('**/api/search?*', (route) => {
      if (failSearch) {
        failSearch = false;
        return route.fulfill({ status: 503, json: {} });
      }
      return route.fulfill({
        json: {
          query: 'помидоры',
          resolvedProduct: null,
          offers: [
            mockOffer(10, 'Помидоры (кг)', '1400', 'кг', 40),
            mockOffer(11, 'Помидоры черри (упак.)', '950', 'упак.', 90),
          ],
        },
      });
    });
    await field.fill('помидоры');
    await field.press('Enter');
    await expect(page.getByTestId('search-error-notice')).toContainText('Не удалось выполнить поиск.');
    await expect(field).toHaveValue('помидоры');
    await page.getByRole('button', { name: 'Повторить', exact: true }).click();
    await expect(page.getByRole('article')).toHaveCount(2);
    // Compact clock freshness pill sits bottom-left inside .photo (short factual age + full aria-label/title, no overlap with heart).
    const firstCard = page.getByRole('article').first();
    const compactPill = firstCard.locator('[aria-label^="Продавец подтвердил:"]');
    await expect(compactPill).toBeVisible();
    await expect(compactPill).toHaveText('40 мин');
    await expect(compactPill).toHaveAttribute('title', /Продавец подтвердил: 40 мин/);
    const pillGeometry = await firstCard.evaluate((card) => {
      const photo = card.querySelector<HTMLElement>('.i-logo')?.parentElement;
      const pill = photo?.querySelector<HTMLElement>('[aria-label^="Продавец подтвердил:"]');
      const heart = card.querySelector<HTMLElement>('[data-testid="favourite-heart"]');
      if (!photo || !pill || !heart) return null;
      const pb = photo.getBoundingClientRect();
      const bb = pill.getBoundingClientRect();
      const hb = heart.getBoundingClientRect();
      return {
        insidePhoto: bb.left >= pb.left - 1 && bb.right <= pb.right + 1 && bb.top >= pb.top - 1 && bb.bottom <= pb.bottom + 1,
        bottomLeft: (bb.left - pb.left) <= 10 && (pb.bottom - bb.bottom) <= 10,
        overlapsHeart: !(bb.right <= hb.left || bb.left >= hb.right || bb.bottom <= hb.top || bb.top >= hb.bottom),
      };
    });
    expect(pillGeometry).toEqual({ insidePhoto: true, bottomLeft: true, overlapsHeart: false });

    // UI-28-02/03: Opaque popover background, explicit direction words, mixed-unit «По сумме» (never «Самый выгодный»)
    const sortTrigger = page.getByRole('button', { name: /^Порядок результатов:/ });
    await sortTrigger.click();
    const sortMenu = page.getByRole('group', { name: 'Порядок результатов' });
    await expect(sortMenu).toBeVisible();
    await expect(sortMenu.getByRole('button', { name: /По сумме · меньше/ })).toBeVisible();
    await expect(sortMenu.getByRole('button', { name: /По сумме · больше/ })).toBeVisible();
    await expect(sortMenu.getByText(/выгодн/i)).toHaveCount(0);
    const bgAlpha = await sortMenu.evaluate((el) => {
      const bg = getComputedStyle(el).backgroundColor;
      const rgba = bg.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/);
      return rgba ? Number(rgba[1]) : 1;
    });
    expect(bgAlpha).toBe(1);
    // Keyboard Escape closes sort popover and returns focus to trigger
    await page.keyboard.press('Escape');
    await expect(sortMenu).toHaveCount(0);
    await expect(sortTrigger).toBeFocused();
    await page.unroute('**/api/search?*');
  });

  test('UI-29-01/03: nearby return restores list without re-prompting geo and single result renders full-width row', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Explicit viewport test.');
    await page.setViewportSize({ width: 390, height: 844 });
    await mockGeolocation(page, 'grant');

    let nearbyRequests = 0;
    await page.route('**/api/discovery/nearby*', (route) => {
      nearbyRequests += 1;
      return route.fulfill({
        json: {
          offers: [
            {
              ...mockOffer(20, 'Баранина', '4200', 'кг', 60, 500),
              id: seedIds.lambOffer,
              product: { id: seedIds.lambProduct, name: 'Баранина' },
              seller: { id: seedIds.seller, displayName: 'Асыл Ет, тестовый продавец' },
              location: {
                id: seedIds.location,
                name: 'Тестовая мясная точка',
                addressText: 'Алматы, Зелёный базар, тестовый павильон 12',
                openingHours: templateOpeningHours(),
                contacts: { phoneE164: '+77015550101' },
              },
            },
          ],
        },
      });
    });

    await page.goto('/nearby');
    await page.getByRole('button', { name: 'Определить местоположение', exact: true }).click();
    // UI-29-03: single nearby result uses full-width search-row layout, not 2-column tile
    await expect(page.getByTestId('nearby-single-row')).toHaveCount(1);
    await expect(page.getByTestId('nearby-tile')).toHaveCount(0);
    expect(await geoCalls(page)).toBe(1);
    expect(nearbyRequests).toBe(1);

    // Coordinates are never stored in sessionStorage/localStorage
    const storageDump = await page.evaluate(() => JSON.stringify({ s: Object.entries(sessionStorage), l: Object.entries(localStorage) }));
    expect(storageDump).not.toContain('43.238949');
    expect(storageDump).not.toContain('76.889709');

    // Open offer and return -> restores list without re-prompting geolocation or re-fetching
    await page.getByTestId('nearby-single-row').getByRole('link', { name: 'Баранина', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/offers/${seedIds.lambOffer}`));
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.getByTestId('nearby-single-row')).toHaveCount(1);
    expect(await geoCalls(page)).toBe(1);
    expect(nearbyRequests).toBe(1);
  });

  test('UI-30/31/32/33: clock freshness, compact no-photo, 1-point seller, favourites heart+undo, interest aria-describedby, report non-duplicate, BuyerMore logout', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Explicit viewport test.');
    await page.setViewportSize({ width: 390, height: 844 });

    // UI-30: Offer page (seeded lamb has 0 photos, 1 public point for its seller)
    await page.goto(`/offers/${seedIds.lambOffer}`);
    // UI-30-01: explicit freshness text with clock icon
    await expect(page.getByText(/Продавец подтвердил цену и наличие/)).toBeVisible();
    // UI-30-02 / UI-18-03: compact no-photo bar (never a giant 312x312 empty box)
    const noPhoto = page.getByTestId('offer-no-photo');
    await expect(noPhoto).toBeVisible();
    expect((await noPhoto.boundingBox())!.height).toBeLessThan(120);
    // UI-30-02: 1-point seller renders as plain attribution (<p>), not an <a> link to a 1-item list
    const sellerNode = page.getByTestId('offer-seller');
    await expect(sellerNode).toBeVisible();
    expect(await sellerNode.evaluate((el) => el.tagName)).toBe('P');

    // UI-31-03: Interest confirmation dialog has «Добавить в подборку» + aria-describedby pointing to no-auto-notifications notice
    await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { id: id(90), phone: '+77000000090' } } }));
    await page.route('**/api/seller/me', (route) => route.fulfill({ json: { seller: null } }));
    await page.route('**/api/interests*', (route) => route.fulfill({ json: { interests: [] } }));
    await page.reload();
    await page.getByTestId('offer-track-button').click();
    const confirmDialog = page.getByTestId('track-confirm-dialog');
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog.getByTestId('track-confirm-accept')).toHaveText('Добавить в подборку');
    const describedByIds = (await confirmDialog.getAttribute('aria-describedby') ?? '').trim().split(/\s+/).filter(Boolean);
    expect(describedByIds.length).toBeGreaterThan(0);
    const describedTexts = await Promise.all(describedByIds.map((elId) => page.locator(`[id="${elId}"]`).textContent()));
    expect(describedTexts.join(' ')).toContain('Уведомления пока не отправляются.');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await expect(confirmDialog).toHaveCount(0);

    // UI-31-01/02: Favourites uses filled Heart + Undo toast, and does not push to empty /for-you when 0 interests
    let favList = [
      {
        id: id(70),
        offerId: seedIds.lambOffer,
        locationId: seedIds.location,
        savedAt: ago(15),
        state: 'available',
        offer: {
          ...mockOffer(71, 'Баранина', '4200', 'кг', 60),
          id: seedIds.lambOffer,
          location: {
            id: seedIds.location,
            name: 'Тестовая мясная точка',
            addressText: 'Алматы, Зелёный базар, тестовый павильон 12',
            openingHours: templateOpeningHours(),
            contacts: { phoneE164: '+77015550101' },
          },
        },
      },
    ];
    await page.route('**/api/favourites*', async (route) => {
      if (route.request().method() === 'DELETE') {
        favList = [];
        return route.fulfill({ status: 204, body: '' });
      }
      if (route.request().method() === 'PUT' || route.request().method() === 'POST') {
        favList = [
          {
            id: id(70),
            offerId: seedIds.lambOffer,
            locationId: seedIds.location,
            savedAt: ago(15),
            state: 'available',
            offer: {
              ...mockOffer(71, 'Баранина', '4200', 'кг', 60),
              id: seedIds.lambOffer,
              location: {
                id: seedIds.location,
                name: 'Тестовая мясная точка',
                addressText: 'Алматы, Зелёный базар, тестовый павильон 12',
                openingHours: templateOpeningHours(),
                contacts: { phoneE164: '+77015550101' },
              },
            },
          },
        ];
        return route.fulfill({ status: 201, json: { id: id(70) } });
      }
      return route.fulfill({ json: { userId: id(90), count: favList.length, favourites: favList } });
    });
    await page.goto('/favourites');
    await expect(page.getByTestId('favourites-for-you-link')).toHaveCount(0);
    const favHeart = page.getByTestId('favourite-heart').first();
    await expect(favHeart).toBeVisible();
    await expect(favHeart).toHaveAttribute('aria-label', /Убрать из сохранённого:/);
    await favHeart.click();
    await expect(page.getByTestId('fav-undo-toast')).toBeVisible();
    await expect(page.getByTestId('fav-undo-button')).toHaveText('Вернуть');
    await page.getByTestId('fav-undo-button').click();
    await expect(page.getByTestId('favourite-entry')).toHaveCount(1);

    // UI-32-01/02/03: Report flow non-duplicate heading, «Что отличалось? · по желанию», aria-describedby PII, Back preserves state
    await page.goto(`/offers/${seedIds.lambOffer}`);
    await page.getByRole('button', { name: 'Есть проблема' }).click();
    await page.getByRole('button', { name: 'Цена другая' }).click();
    await expect(page.getByRole('heading', { name: 'Цена другая' })).toBeVisible();
    const commentField = page.getByRole('textbox', { name: 'Что отличалось? · по желанию' });
    await expect(commentField).toBeVisible();
    const commentDescribedBy = await commentField.getAttribute('aria-describedby');
    expect(commentDescribedBy).toContain('report-privacy');
    await commentField.fill('На витрине 4600');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page.locator('button[data-reason="price_mismatch"]')).toHaveAttribute('aria-current', 'true');
    await page.locator('button[data-reason="price_mismatch"]').click();
    await expect(commentField).toHaveValue('На витрине 4600');

    // UI-33-01/02/03: BuyerMore logout icon + «Выйти из аккаунта», «Продавцам», >=44px language toggle
    await page.goto('/more');
    const logoutBtn = page.getByTestId('buyer-more-logout');
    await expect(logoutBtn).toBeVisible();
    await expect(logoutBtn).toContainText('Выйти из аккаунта');
    await expect(page.getByTestId('buyer-more-seller-entry')).toContainText('Продавцам');
    for (const langName of ['Русский', 'Қазақша']) {
      const box = (await page.getByRole('button', { name: langName, exact: true }).boundingBox())!;
      expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
    }
  });

  test('Multi-viewport zero horizontal overflow across 320..1920 in RU and KK', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Drives all 7 viewports explicitly.');
    test.setTimeout(90_000);
    const viewports = [320, 360, 390, 430, 768, 1366, 1920] as const;
    const routes = ['/welcome', '/', '/nearby', '/favourites', '/more', '/more/help'] as const;

    for (const locale of ['ru', 'kk'] as const) {
      await setLocaleCookie(page.context(), locale);
      for (const route of routes) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(route);
        for (const width of viewports) {
          await page.setViewportSize({ width, height: 844 });
          await expectNoHorizontalOverflow(page, `${locale} ${route} @ ${width}px`);
        }
      }
    }
    await setLocaleCookie(page.context(), 'ru');
  });
});
