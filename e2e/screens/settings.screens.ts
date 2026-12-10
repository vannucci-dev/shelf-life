import { expect, test, type Page } from '@playwright/test';
import {
  USER,
  fakeBackend,
  type FakeBackend,
  type FakeBackendOptions,
} from '../backend/fakeBackend';
import { ALEX, BOARD_DATE, seedSamples } from './sampleData';

/**
 * Captures for the side-by-side check against the design canvas (design §11.4),
 * task 30: Settings, Household, Invite, DisplayName, Account, DeleteAccount,
 * NotificationsBlocked, NotificationsIphone, SignIn, SignInCode, JoinCode,
 * JoinConfirm, JoinBringItems and JoinCodeError. Run with `npm run screens`;
 * PNGs land in `screens/task-30/`. Review aids, not tests.
 */

test.use({ serviceWorkers: 'block' });

const SAM = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';

/** The boards' household: Lorenzo (me, owner) and Alex; Sam too on the Household board. */
function vannucci(backend: FakeBackend, withSam = false) {
  backend.household.name = 'Vannucci home';
  backend.household.members = [
    { user_id: USER.id, name: 'Lorenzo', role: 'owner', joined_at: '2026-11-20T09:00:00Z' },
    { user_id: ALEX, name: 'Alex', role: 'member', joined_at: '2026-12-02T18:00:00Z' },
    ...(withSam
      ? [{ user_id: SAM, name: 'Sam', role: 'member' as const, joined_at: '2026-12-06T12:00:00Z' }]
      : []),
  ];
}

async function open(page: Page, path: string, options: FakeBackendOptions = {}) {
  await page.clock.setFixedTime(BOARD_DATE);
  const backend = await fakeBackend(page, options);
  vannucci(backend, path.startsWith('/settings/household'));
  backend.household.invites = [{ code: 'K7Q2MX', expires_at: '2026-12-15T10:30:00Z' }];
  return backend;
}

async function go(page: Page, path: string) {
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
}

async function shot(page: Page, name: string) {
  // Let sheets finish sliding in.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `screens/task-30/${name}.png` });
}

test('Settings', async ({ page }) => {
  const backend = await open(page, '/settings');
  backend.household.invites = [];
  await page.addInitScript(() => {
    localStorage.setItem('shelf-life:onboarded', '1');
  });
  await go(page, '/settings');
  await expect(page.getByRole('heading', { name: 'Household · Vannucci home' })).toBeVisible();
  await shot(page, 'settings');
});

test('Household', async ({ page }) => {
  await open(page, '/settings/household');
  await go(page, '/settings/household');
  await expect(page.getByText('Invite link · K7Q2MX')).toBeVisible();
  await shot(page, 'household');
});

test('Invite', async ({ page }) => {
  await page.addInitScript(() => {
    // The board shows the share button, which phones have.
    Object.defineProperty(navigator, 'share', { value: () => Promise.resolve() });
  });
  await open(page, '/settings/household');
  await go(page, '/settings/household');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await expect(page.getByText('Or they can type the code')).toBeVisible();
  await shot(page, 'invite');
});

test('DisplayName', async ({ page }) => {
  const backend = await open(page, '/sign-in', { provider: 'google' });
  backend.household.members = [
    { user_id: USER.id, name: 'Alex', role: 'owner', joined_at: '2026-12-08T09:00:00Z' },
  ];
  await go(page, '/sign-in?next=%2Fjoin%2FK7Q2MX');
  await expect(page.getByLabel('Your name')).toHaveValue('Alex');
  await page.getByLabel('Your name').focus();
  await shot(page, 'display-name');
});

test('Account', async ({ page }) => {
  await open(page, '/settings/account', { provider: 'google' });
  await go(page, '/settings/account');
  await expect(page.getByLabel('Your name')).toHaveValue('Lorenzo');
  await shot(page, 'account');
});

test('DeleteAccount', async ({ page }) => {
  await open(page, '/settings/account', { provider: 'google' });
  await go(page, '/settings/account');
  await expect(page.getByLabel('Your name')).toHaveValue('Lorenzo');
  await page.getByRole('button', { name: 'Delete account' }).click();
  await shot(page, 'delete-account');
});

test('NotificationsBlocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'denied' });
  });
  await open(page, '/settings/notifications');
  await go(page, '/settings/notifications');
  await expect(page.getByText('Notifications are blocked')).toBeVisible();
  await shot(page, 'notifications-blocked');
});

test.describe('on an iPhone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });

  test('NotificationsIphone', async ({ page }) => {
    await page.addInitScript(() => {
      // Safari outside the Home Screen app has no Push API.
      delete (window as unknown as Record<string, unknown>).PushManager;
    });
    await open(page, '/settings/notifications');
    await go(page, '/settings/notifications');
    await expect(page.getByText('Add Shelf Life to your Home Screen')).toBeVisible();
    await shot(page, 'notifications-iphone');
  });
});

test('SignIn', async ({ page }) => {
  await open(page, '/sign-in', { signedIn: false, google: true });
  await go(page, '/join/K7Q2MX');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await shot(page, 'sign-in');
});

test('SignInCode', async ({ page }) => {
  await open(page, '/sign-in', { signedIn: false, google: true });
  await go(page, '/sign-in?next=%2Fjoin%2FK7Q2MX');
  await page.getByLabel('Email').fill('alex@example.com');
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code').fill('482');
  await shot(page, 'sign-in-code');
});

/** Someone with their own household of one, invited to Vannucci home. */
async function invited(page: Page, items: boolean) {
  await page.clock.setFixedTime(BOARD_DATE);
  const backend = await fakeBackend(page);
  if (items) seedSamples(backend);
  backend.household.members = [
    { user_id: USER.id, name: 'Alex', role: 'owner', joined_at: '2026-12-08T09:00:00Z' },
  ];
  backend.inviteTo = {
    code: 'K7Q2MX',
    household: {
      id: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a',
      name: 'Vannucci home',
      members: [
        {
          user_id: '1b2c3d4e-0000-4000-8000-000000000001',
          name: 'Lorenzo',
          role: 'owner',
          joined_at: '2026-11-20T09:00:00Z',
        },
      ],
    },
    items: [],
  };
  return backend;
}

test('JoinCode', async ({ page }) => {
  await invited(page, false);
  await go(page, '/join');
  await page.getByLabel('Invite code').fill('K7Q2MX');
  await shot(page, 'join-code');
});

test('JoinCodeError', async ({ page }) => {
  await invited(page, false);
  await go(page, '/join/K7Q2MZ');
  await expect(page.getByRole('alert')).toBeVisible();
  await shot(page, 'join-code-error');
});

test('JoinConfirm', async ({ page }) => {
  const backend = await invited(page, false);
  backend.inviteTo!.household.members.push({
    user_id: ALEX,
    name: 'Alex',
    role: 'member',
    joined_at: '2026-12-02T18:00:00Z',
  });
  backend.household.members[0]!.name = 'Sam';
  await go(page, '/join/K7Q2MX');
  await expect(page.getByRole('heading', { name: 'Vannucci home' })).toBeVisible();
  await shot(page, 'join-confirm');
});

test('JoinBringItems', async ({ page }) => {
  await invited(page, true);
  await go(page, '/join/K7Q2MX');
  await page.getByRole('button', { name: 'Join Vannucci home' }).click();
  await expect(page.getByRole('radio', { name: /Bring them with me/ })).toBeVisible();
  await shot(page, 'join-bring-items');
});
