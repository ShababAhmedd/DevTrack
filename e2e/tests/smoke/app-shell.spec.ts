import { expect, test } from '@playwright/test';
import { NavBar } from '../../pages/NavBar.ts';

// AGL-33.1: proves the framework runs against the app.
// Home is public, so a signed-out visitor sees it with a Sign in link.

test('signed-out visitor sees the public home page @smoke', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'DevTrack' }),
  ).toBeVisible();
  await new NavBar(page).expectSignedOut();
});

test('unknown page shows "Page not found" with a link home @smoke', async ({
  page,
}) => {
  await page.goto('/this-page-does-not-exist');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeVisible();

  await page.getByRole('link', { name: 'Go to home' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'DevTrack' }),
  ).toBeVisible();
});
