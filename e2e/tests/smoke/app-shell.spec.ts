import { expect, test } from '@playwright/test';
import { LoginPage } from '../../pages/LoginPage.ts';

// AGL-33.1: proves the framework runs against the app.
// Home needs sign-in (demo feedback), so a signed-out visitor lands on /login.

test('signed-out visitor opening home is sent to the login page @smoke', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(new LoginPage(page).heading).toBeVisible();
});

test('unknown page shows "Page not found" with a link home @smoke', async ({
  page,
}) => {
  await page.goto('/this-page-does-not-exist');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeVisible();

  // Home needs sign-in, so the link takes a signed-out visitor to /login.
  await page.getByRole('link', { name: 'Go to home' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(new LoginPage(page).heading).toBeVisible();
});
