import { expect, test } from '@playwright/test';
import { LoginPage } from '../../pages/LoginPage.ts';
import { NavBar } from '../../pages/NavBar.ts';
import { NoAccessPage } from '../../pages/NoAccessPage.ts';
import { ADMIN, ALL_USERS, PASSWORD, TEAM_MEMBER } from '../../utils/users.ts';

// AGL-33.2: tests that use the page objects for login and navigation.
// Sign-in tests need the backend and the database. CI does not start them yet:
// set E2E_BACKEND=true to run them there too.
const needsBackend = !!process.env.CI && !process.env.E2E_BACKEND;

test.describe('login form validation', () => {
  test('empty form shows both field errors @auth', async ({ page }) => {
    const login = new LoginPage(page);
    await login.goto();
    await login.submit.click();
    await login.expectFieldError('Email is required.');
    await login.expectFieldError('Password is required.');
  });

  test('invalid email shows an email error @auth', async ({ page }) => {
    const login = new LoginPage(page);
    await login.goto();
    await login.login('not-an-email', 'something');
    await login.expectFieldError('Enter a valid email address.');
  });
});

test.describe('sign in and navigation (needs the backend)', () => {
  test.skip(needsBackend, 'needs the backend and the database');

  test('wrong password shows an error and clears the password @auth', async ({
    page,
  }) => {
    const login = new LoginPage(page);
    await login.goto();
    // A made-up email, so no seed account gets close to the 5-failure lockout.
    await login.login(`nobody-${Date.now()}@devtrack.local`, 'wrong-password');
    await login.expectServerError();
    // The generic message means the server was not reached, so it must not appear here.
    await expect(login.serverError).not.toContainText('Something went wrong');
    await expect(login.password).toHaveValue('');
    await expect(page).toHaveURL(/\/login$/);
  });

  for (const user of ALL_USERS) {
    test(`${user.label} signs in and sees the right menu @nav`, async ({
      page,
    }) => {
      const login = new LoginPage(page);
      const nav = new NavBar(page);
      await login.goto();
      await login.login(user.email, PASSWORD);
      await expect(page).toHaveURL(/\/$/);
      await nav.expectMenu(user.menu);
    });
  }

  test('admin can open the Users page @nav', async ({ page }) => {
    const login = new LoginPage(page);
    const nav = new NavBar(page);
    await login.goto();
    await login.login(ADMIN.email, PASSWORD);
    await nav.open('Users');
    await expect(page).toHaveURL(/\/admin\/users$/);
  });

  test('team member opening /admin/users gets the no-access page @nav', async ({
    page,
  }) => {
    const login = new LoginPage(page);
    await login.goto();
    await login.login(TEAM_MEMBER.email, PASSWORD);
    await expect(page).toHaveURL(/\/$/);
    await page.goto('/admin/users');
    await new NoAccessPage(page).expectVisible();
  });

  test('signed-out visitor opening /admin/users is sent to the login page @auth', async ({
    page,
  }) => {
    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/login$/);
    await new NavBar(page).expectSignedOut();
  });

  // Demo feedback (FR-AUTH-02, NFR-SEC-02): after an admin deactivates a signed-in
  // user, their next page change ends on /login and they stay signed out.
  test('deactivated user is sent to the login page on the next click and after a reload @auth', async ({
    page,
    request,
  }) => {
    // Setup through the API: the admin creates a team member.
    const email = `deactivated-${Date.now()}@devtrack.local`;
    const temporary = 'Temp1234x';
    const adminLogin = await request.post('/api/v1/auth/login', {
      data: { email: ADMIN.email, password: PASSWORD },
    });
    expect(adminLogin.ok()).toBeTruthy();
    const { accessToken } = (await adminLogin.json()) as {
      accessToken: string;
    };
    const headers = { Authorization: `Bearer ${accessToken}` };
    const created = await request.post('/api/v1/admin/users', {
      headers,
      data: {
        fullName: 'Deactivated Check',
        email,
        role: 'TEAM_MEMBER',
        temporaryPassword: temporary,
      },
    });
    expect(created.ok()).toBeTruthy();
    const { id } = (await created.json()) as { id: string };

    // The new user signs in and sets their own password.
    const login = new LoginPage(page);
    await login.goto();
    await login.login(email, temporary);
    await expect(page).toHaveURL(/\/set-password$/);
    await page.getByLabel('Temporary password').fill(temporary);
    await page.getByLabel('New password', { exact: true }).fill('NewPass123');
    await page.getByLabel('Confirm new password').fill('NewPass123');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page).toHaveURL(/\/$/);
    await new NavBar(page).expectMenu(TEAM_MEMBER.menu);

    // The admin deactivates them while they are signed in.
    const deactivated = await request.patch(`/api/v1/admin/users/${id}`, {
      headers,
      data: { isActive: false },
    });
    expect(deactivated.ok()).toBeTruthy();

    // Next click: a page that does not call the API itself.
    await page.getByRole('link', { name: 'Projects' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await new NavBar(page).expectSignedOut();

    // Home is public: opening it shows the signed-out view, not the menu.
    await page.goto('/');
    await expect(page).toHaveURL(/\/$/);
    await new NavBar(page).expectSignedOut();
  });
});
