import { expect, test } from '@playwright/test';
import { LoginPage } from '../../pages/LoginPage.ts';
import { PASSWORD } from '../../utils/users.ts';

// AGL-15.1: create an issue on the project page and open it on its detail page.
// Needs the backend and the database, like the sign-in tests.
const needsBackend = !!process.env.CI && !process.env.E2E_BACKEND;

// Team member in ECOM but not in HRMS (db/prisma/seed-data.ts).
const HASAN = 'hasan@devtrack.local';

// One test, so one sign-in: the whole suite stays within the 10 logins per
// minute per IP (NFR-SEC-07).
test.describe('issue screens (needs the backend)', () => {
  test.skip(needsBackend, 'needs the backend and the database');

  test('a member creates a Bug and opens it; an issue of another project is not found @regression', async ({
    page,
  }) => {
    const stamp = Date.now();
    const title = `Duplicate registration allowed ${stamp}`;
    const environment = `Staging, Chrome 130 ${stamp}`;
    const login = new LoginPage(page);
    await login.goto();
    await login.login(HASAN, PASSWORD);
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/projects/ECOM');
    await page.getByRole('button', { name: 'Create issue' }).click();
    const form = page.getByRole('dialog', { name: 'New issue' });
    await form.getByLabel('Type *').selectOption('BUG');
    // FR-BUG-01: the bug fields only show for a Bug.
    await expect(form.getByText('Bug details')).toBeVisible();
    await form.getByLabel('Title *').fill(title);
    await form.getByLabel('Environment *').fill(environment);
    await form
      .getByLabel('Steps to reproduce *')
      .fill('1. Register with an email 2. Register again with the same email');
    await form
      .getByLabel('Expected result *')
      .fill('Second registration is refused');
    await form
      .getByLabel('Actual result *')
      .fill(`Second registration succeeds ${stamp}`);
    await form.getByLabel('Severity *').selectOption('MAJOR');
    await form.getByRole('button', { name: 'Create issue' }).click();

    // FR-ISS-07: the new issue opens on its own page with its bug details.
    await expect(page).toHaveURL(/\/issues\/ECOM-\d+$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(title);
    await expect(page.getByText(environment)).toBeVisible();
    await expect(
      page.getByText(`Second registration succeeds ${stamp}`),
    ).toBeVisible();

    // BR-03: Hasan is not in HRMS, so its issue gets the same page as one
    // that does not exist.
    for (const key of ['HRMS-5', 'ECOM-9999']) {
      await page.goto(`/issues/${key}`);
      await expect(
        page.getByRole('heading', { name: 'Issue not found' }),
      ).toBeVisible();
    }
  });
});
