import { expect, test } from '@playwright/test';
import { firstVisitState } from './browser-state';

// ASTAP rebrand: animated /welcome first-entry demo is removed from user routes.
// Navigating to /welcome redirects cleanly to / and fetches zero welcome-flight animation frames.
test.use({ storageState: firstVisitState });

test('/welcome redirects cleanly to / without requesting welcome-flight animation assets', async ({ page }) => {
  const flightRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/kaida/welcome-flight/')) flightRequests.push(request.url());
  });

  await page.goto('/welcome');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('img', { name: 'ASTAP' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Что ищете?');
  await expect(page.getByTestId('welcome-flight')).toHaveCount(0);
  await expect(page.getByTestId('welcome-demo-card')).toHaveCount(0);
  expect(flightRequests).toEqual([]);
});
