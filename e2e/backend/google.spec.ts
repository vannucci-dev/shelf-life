import { expect, test } from '@playwright/test';
import { fakeBackend, USER } from './fakeBackend';

test.use({ serviceWorkers: 'block' });

// Task 19, Req 12: "Continue with Google" leaves for Google in the same window
// (no popup), comes back to the page it started on, and swaps the one-time code
// for a session with the PKCE verifier this device kept.
test('signs in with Google and comes back to Settings', async ({ page }) => {
  const backend = await fakeBackend(page, { signedIn: false, google: true });

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Continue with Google' }).click();

  await expect(page.getByText(`Signed in as ${USER.email}`)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/settings');
  expect(new URL(page.url()).search).toBe('');

  const [authorize] = backend.authorizeRequests;
  expect(authorize?.get('provider')).toBe('google');
  expect(authorize?.get('code_challenge_method')).toBe('s256');
  expect(authorize?.get('prompt')).toBe('select_account');
  expect(backend.codeExchanges).toHaveLength(1);
});

test('explains a cancelled Google sign-in and keeps the email code', async ({ page }) => {
  await fakeBackend(page, { signedIn: false, google: true, googleAnswer: 'deny' });

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Continue with Google' }).click();

  await expect(page.getByRole('alert')).toHaveText('Google sign-in was cancelled.');
  expect(new URL(page.url()).search).toBe('');
  await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();
});

test('hides Google while the provider is off', async ({ page }) => {
  await fakeBackend(page, { signedIn: false });
  await page.goto('/settings');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
});
