import { expect, test } from '@playwright/test';
import { fakeBackend, USER } from './fakeBackend';
import { openAddItem } from '../nav';

test.use({ serviceWorkers: 'block' });

const ANN = {
  user_id: '7a2b9c3d-1e4f-4a5b-8c6d-9e0f1a2b3c4d',
  name: 'Ann',
  role: 'owner' as const,
  joined_at: '2026-11-01T09:00:00Z',
};

// Task 22, Req 11.2, 11.7: the owner invites from Settings → Household, sees the
// code and link to send, and can revoke the invite.
test('the owner creates an invite and revokes it', async ({ page }) => {
  const backend = await fakeBackend(page);
  await page.goto('/settings');

  const section = page.locator('section', {
    has: page.getByRole('heading', { name: 'Household' }),
  });
  await expect(section.getByRole('list', { name: 'Members' })).toContainText('cook (you)Owner');
  await section.getByRole('button', { name: 'Invite someone' }).click();

  const card = section.getByRole('group', { name: 'New invite' });
  await expect(card).toContainText('K7MPQ2');
  await expect(card).toContainText('/join/K7MPQ2');
  await expect(section.getByRole('list', { name: 'Open invites' })).toContainText('K7MPQ2');

  await section.getByRole('button', { name: 'Revoke invite K7MPQ2' }).click();
  await expect(section.getByRole('list', { name: 'Open invites' })).toHaveCount(0);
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
  await openAddItem(page);
  const sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('My oat milk');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'My oat milk' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect
    .poll(() => backend.rows('items').map((r) => [r.name, r.owner_id]))
    .toEqual([['My oat milk', USER.id]]);

  // The invite link, as if tapped in a message.
  await page.goto('/join/k7mpq2');
  await expect(page.getByRole('heading', { name: 'Join a household' })).toBeVisible();
  await expect(page.getByText('Join Ann’s household with Ann?')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Bring my 1 item' })).toBeChecked();
  await page.getByRole('button', { name: 'Join' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'You’ve joined' })).toHaveText(
    'You’ve joined Ann’s household. Your 1 item came with you.',
  );
  const join = backend.rpcCalls.find((c) => c.name === 'join_household');
  expect(join?.args).toEqual({ p_code: 'K7MPQ2', p_bring_items: true });

  await page.getByRole('button', { name: 'Go to the inventory' }).click();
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
  const section = page.locator('section', {
    has: page.getByRole('heading', { name: 'Household' }),
  });
  await expect(section.getByText('Ann’s household')).toBeVisible();
  await expect(section.getByRole('list', { name: 'Members' })).toContainText('AnnOwner');
  await section.getByRole('button', { name: 'Leave household…' }).click();
  await section.getByRole('button', { name: 'Yes, leave' }).click();
  await expect(section.getByText('You left Ann’s household.')).toBeVisible();

  await page.getByRole('link', { name: 'Inventory' }).click();
  await expect(page.getByText('Ann’s halloumi')).toHaveCount(0);
  await expect(page.getByText('My oat milk')).toHaveCount(0);
});
