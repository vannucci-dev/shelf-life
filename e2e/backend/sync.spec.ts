import { expect, test } from '@playwright/test';
import { fakeBackend, USER } from './fakeBackend';
import { addManually } from '../nav';

test.use({ serviceWorkers: 'block' });

// Req 7.2, 7.3: sign in with the emailed code, edit with no connection, and the
// change reaches the server once the phone is back online. A change made on
// another device then arrives here.
test('sign in, edit offline, and the change syncs when the connection returns', async ({
  page,
  context,
}) => {
  const backend = await fakeBackend(page, { signedIn: false });

  await page.goto('/sign-in?next=%2Fsettings%2Faccount');
  await page.getByLabel('Email').fill(USER.email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Your name')).toHaveValue('cook');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();
  await expect(page.getByText(USER.email)).toBeVisible();
  await expect(page.getByText(/^Today at \d\d:\d\d$/)).toBeVisible();

  // Lose the connection, then add and edit an item.
  await page.getByRole('button', { name: 'Close' }).click();
  await context.setOffline(true);
  backend.offline = true;
  await expect(page.getByRole('status').filter({ hasText: 'Offline' })).toBeVisible();
  await page.getByRole('link', { name: 'Inventory' }).click();
  await addManually(page, { name: 'Oat milk', quantity: '2' });
  const row = page.getByRole('listitem').filter({ hasText: 'Oat milk' });
  await expect(row).toBeVisible();
  await row.getByRole('button').click();
  const detail = page.getByRole('dialog', { name: 'Oat milk' });
  await detail.getByRole('button', { name: 'One less Oat milk' }).click();
  await expect(detail.getByRole('status')).toHaveText('1');
  await page.keyboard.press('Escape');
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

// Households (Req 7.3, 11): a quantity changed on one member's phone shows on
// the others' within seconds. The phone pushes right after the tap, and the
// others pull as soon as Realtime says a row changed, without waiting for
// their 60-second timer or for the app to be reopened.
test("a household member's quantity change shows here without reopening the app", async ({
  page,
}) => {
  const backend = await fakeBackend(page);
  const at = new Date().toISOString();
  const eggs = {
    id: '3c1d7a52-9e0b-4f4e-8a6d-2b7c9e1f0a11',
    owner_id: '7a2d9c41-5b6e-4f3a-9c8d-1e2f3a4b5c6d',
    name: 'Eggs',
    location: 'fridge',
    quantity: 6,
    expiry_kind: 'none',
    source: 'manual',
    status: 'active',
    created_at: at,
    updated_at: at,
    deleted_at: null,
    field_updated_at: {
      name: at,
      location: at,
      quantity: at,
      expiry_kind: at,
      source: at,
      status: at,
    },
  };
  backend.insertRemote('items', eggs);

  await page.goto('/inventory');
  await page.getByRole('button', { name: /^Eggs/ }).click();
  // The detail sheet follows the item live, so the other phone's change shows there.
  const row = page.getByRole('dialog', { name: 'Eggs' });
  await expect(row.getByRole('status')).toHaveText('6');
  await expect.poll(() => backend.realtimeTables()).toContain('items');

  // The other member uses two eggs on their phone.
  const later = new Date(Date.parse(at) + 60_000).toISOString();
  backend.insertRemote('items', {
    ...eggs,
    quantity: 4,
    updated_at: later,
    field_updated_at: { ...eggs.field_updated_at, quantity: later },
  });
  await expect(row.getByRole('status')).toHaveText('4');

  // This phone uses one: the server has it within seconds, no focus or timer needed.
  await row.getByRole('button', { name: 'One less Eggs' }).click();
  await expect(row.getByRole('status')).toHaveText('3');
  await expect.poll(() => backend.rows('items')[0]?.quantity, { timeout: 4_000 }).toBe(3);
});
