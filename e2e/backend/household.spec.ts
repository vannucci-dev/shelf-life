import { expect, test } from '@playwright/test';
import { fakeBackend, USER } from './fakeBackend';
import { addManually } from '../nav';

test.use({ serviceWorkers: 'block' });

const ANN = {
  user_id: '7a2b9c3d-1e4f-4a5b-8c6d-9e0f1a2b3c4d',
  name: 'Ann',
  role: 'owner' as const,
  joined_at: '2026-11-01T09:00:00Z',
};

// Task 22, Req 11.2, 11.7: the owner invites from Settings → Household, sees the
// code and link to send, and can cancel the invite.
test('the owner creates an invite and cancels it', async ({ page }) => {
  const backend = await fakeBackend(page);
  await page.goto('/settings');

  const manage = page.getByRole('button', { name: /Manage household/ });
  await expect(manage).toContainText('cookYou · owner');
  await manage.click();
  await expect(page.getByRole('heading', { name: 'Cook’s household', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Invite someone' }).click();

  const sheet = page.getByRole('dialog', { name: 'Invite someone' });
  await expect(sheet).toContainText('Or they can type the codeK7MPQ2');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Invite link · K7MPQ2')).toBeVisible();

  await page.getByRole('button', { name: 'Cancel invite K7MPQ2' }).click();
  await expect(page.getByText('Invite link · K7MPQ2')).toHaveCount(0);
  expect(backend.rpcCalls.map((c) => c.name)).toContain('revoke_invite');
});

// Task 22, Req 11.3–11.5: open an invite link, see who is in the household,
// join bringing my items, see the shared inventory, then leave with nothing.
test('join a household with my items, then leave it', async ({ page }) => {
  const backend = await fakeBackend(page);
  backend.inviteTo = {
    code: 'K7MPQ2',
    household: {
      id: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a',
      name: 'Ann’s household',
      members: [ANN],
    },
    items: [
      {
        id: 'a1a1a1a1-0000-4000-8000-000000000001',
        owner_id: ANN.user_id,
        name: 'Ann’s halloumi',
        location: 'fridge',
        expiry_kind: 'none',
        source: 'manual',
        status: 'active',
        created_at: '2026-12-01T09:00:00.000Z',
        updated_at: '2026-12-01T09:00:00.000Z',
        deleted_at: null,
      },
    ],
  };

  // Something of my own first, synced to the server.
  await page.goto('/inventory');
  await addManually(page, { name: 'My oat milk' });
  await expect(page.getByRole('listitem').filter({ hasText: 'My oat milk' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect
    .poll(() => backend.rows('items').map((r) => [r.name, r.owner_id]))
    .toEqual([['My oat milk', USER.id]]);

  // The invite link, as if tapped in a message.
  await page.goto('/join/k7mpq2');
  await expect(page.getByRole('heading', { name: 'Join a household' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Members' })).toContainText('AnnOwner');
  await page.getByRole('button', { name: 'Join Ann’s household' }).click();
  await expect(page.getByRole('radio', { name: /Bring them with me/ })).toBeChecked();
  await page.getByRole('button', { name: 'Join with my 1 item' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'You joined' })).toHaveText(
    'You joined Ann’s household. Your 1 item came too.',
  );
  const join = backend.rpcCalls.find((c) => c.name === 'join_household');
  expect(join?.args).toEqual({ p_code: 'K7MPQ2', p_bring_items: true });

  await page.getByRole('link', { name: 'Inventory' }).click();
  // Req 11.13: Ann's item says she added it; mine doesn't need saying.
  await expect(page.getByRole('listitem').filter({ hasText: 'Ann’s halloumi' })).toContainText(
    'added by Ann',
  );
  await expect(page.getByRole('listitem').filter({ hasText: 'My oat milk' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'My oat milk' })).not.toContainText(
    /added by/i,
  );

  // Settings shows the new household; leave it.
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Household · Ann’s household' })).toBeVisible();
  await page.getByRole('button', { name: /Manage household/ }).click();
  await expect(page.getByRole('heading', { name: 'Members · 2' })).toBeVisible();
  await expect(page.getByText('If you leave, the food stays with the household')).toBeVisible();
  await page.getByRole('button', { name: 'Leave household' }).click();
  await page
    .getByRole('alertdialog', { name: 'Leave Ann’s household?' })
    .getByRole('button', { name: 'Leave household' })
    .click();
  await expect(page.getByText('You left Ann’s household')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Household · Cook’s household' })).toBeVisible();

  await page.getByRole('link', { name: 'Inventory' }).click();
  await expect(page.getByText('Ann’s halloumi')).toHaveCount(0);
  await expect(page.getByText('My oat milk')).toHaveCount(0);
});

// Req 12.2: an invite opened while signed out goes through sign-in and back.
test('an invite link signs in first, then shows the household', async ({ page }) => {
  const backend = await fakeBackend(page, { signedIn: false });
  backend.inviteTo = {
    code: 'K7MPQ2',
    household: {
      id: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a',
      name: 'Ann’s household',
      members: [ANN],
    },
    items: [],
  };
  await page.goto('/join/K7MPQ2');
  await expect(page.getByText('You’ve been invited to a household.')).toBeVisible();
  await page.getByLabel('Email').fill(USER.email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Your name').fill('Cook');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Ann’s household' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/join/K7MPQ2');
  expect(backend.rpcCalls.find((c) => c.name === 'set_display_name')?.args).toEqual({
    p_name: 'Cook',
  });
});
