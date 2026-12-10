import { expect, test } from '@playwright/test';
import { fakeBackend, USER } from './fakeBackend';

test.use({ serviceWorkers: 'block' });

// Task 19, Req 12: "Continue with Google" leaves for Google in the same window
// (no popup), comes back to the page it started on, and swaps the one-time code
// for a session with the PKCE verifier this device kept.
test('signs in with Google and comes back to Settings', async ({ page }) => {
  const backend = await fakeBackend(page, { signedIn: false, google: true });

  await page.goto('/settings');
  await page.getByRole('button', { name: /Account/ }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();

  // Back from Google on the sign-in page, which asks for a name and goes on to Settings.
  await expect(page.getByRole('heading', { name: 'What should we call you?' })).toBeVisible();
  expect(new URL(page.url()).search).toBe('?next=%2Fsettings');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/settings');
  await page.getByRole('button', { name: /Account/ }).click();
  await expect(page.getByText(USER.email)).toBeVisible();
  await expect(page.getByText('Signed in with').locator('..')).toContainText('Google');

  const [authorize] = backend.authorizeRequests;
  expect(authorize?.get('provider')).toBe('google');
  expect(authorize?.get('code_challenge_method')).toBe('s256');
  expect(authorize?.get('prompt')).toBe('select_account');
  expect(backend.codeExchanges).toHaveLength(1);
});

test('explains a cancelled Google sign-in and keeps the email code', async ({ page }) => {
  await fakeBackend(page, { signedIn: false, google: true, googleAnswer: 'deny' });

  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Continue with Google' }).click();

  await expect(page.getByRole('alert')).toHaveText('Google sign-in was cancelled.');
  expect(new URL(page.url()).search).toBe('');
  await expect(page.getByRole('button', { name: 'Email me a code' })).toBeVisible();
});

test('hides Google while the provider is off', async ({ page }) => {
  await fakeBackend(page, { signedIn: false });
  await page.goto('/sign-in');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
});
