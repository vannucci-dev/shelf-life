import { expect, test } from '@playwright/test';
import { fakeBackend, USER } from './fakeBackend';

test.use({ serviceWorkers: 'block' });

// Req 7.2, 7.3: sign in with the emailed code, edit with no connection, and the
// change reaches the server once the phone is back online. A change made on
// another device then arrives here.
test('sign in, edit offline, and the change syncs when the connection returns', async ({
  page,
  context,
}) => {
  const backend = await fakeBackend(page, { signedIn: false });

  await page.goto('/settings');
  await page.getByLabel('Email').fill(USER.email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await page.getByLabel('Code from the email').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Signed in as ${USER.email}`)).toBeVisible();
  await expect(page.getByText(/Synced with your other devices/)).toBeVisible();

  // Lose the connection, then add and edit an item.
  await context.setOffline(true);
  backend.offline = true;
  await expect(page.getByRole('status').filter({ hasText: 'Offline' })).toBeVisible();
  await page.getByRole('link', { name: 'Inventory' }).click();
  await page.getByRole('button', { name: '+ Add item' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('Oat milk');
  await sheet.getByLabel('Quantity').fill('2');
  await sheet.getByRole('button', { name: 'Add' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'Oat milk' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'One less Oat milk' }).click();
  await expect(row).toContainText('1');

  await page.waitForTimeout(500);
  expect(backend.rows('items')).toHaveLength(0);

  // Back online: the 'online' event triggers a sync, which pushes the outbox.
  backend.offline = false;
  await context.setOffline(false);
  await expect
    .poll(() => backend.rows('items').map((r) => [r.name, r.quantity, r.owner_id]))
    .toEqual([['Oat milk', 1, USER.id]]);

  // Another device adds an item; it shows up at the next sync (here, on focus).
  const pushed = backend.rows('items')[0]!;
  backend.insertRemote('items', {
    ...pushed,
    id: '0d9b8f0e-6c55-4c2f-a0a5-3b1f8f3c7a01',
    name: 'Halloumi',
    quantity: 1,
    updated_at: new Date().toISOString(),
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('listitem').filter({ hasText: 'Halloumi' })).toBeVisible();
});
