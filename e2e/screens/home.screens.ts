import { expect, test, type Page } from '@playwright/test';
import { fakeBackend } from '../backend/fakeBackend';
import { BOARD_DATE, seedSamples } from './sampleData';

/**
 * Captures for the side-by-side check against the design canvas (design §11.4),
 * task 26: Home in each of its board states (Main, HomeEmpty, HomeOneItem,
 * HomeLoading, HomeOffline). Run with `npm run screens`; PNGs land in
 * `screens/task-26/`. Review aids, not tests.
 */

test.use({ serviceWorkers: 'block' });

async function open(page: Page, only?: readonly string[]) {
  await page.clock.setFixedTime(BOARD_DATE);
  const backend = await fakeBackend(page);
  seedSamples(backend, only);
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  return backend;
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `screens/task-26/${name}.png` });
}

test('Main: due items and the Expired card', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('region', { name: 'Use within 3 days' })).toContainText('Peas');
  await expect(page.getByRole('region', { name: 'Expired' })).toContainText('Hummus');
  await shot(page, 'main');
});

test('HomeEmpty: first sign-in', async ({ page }) => {
  await open(page, []);
  await expect(page.getByRole('region', { name: 'Your kitchen is empty' })).toBeVisible();
  await shot(page, 'home-empty');
});

test('HomeOneItem: all clear, next up, and the onboarding card', async ({ page }) => {
  await open(page, ['Greek yoghurt']);
  await expect(page.getByRole('region', { name: '1 of 5 items added' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Nothing to use up yet' })).toContainText(
    'Greek yoghurt',
  );
  await shot(page, 'home-one-item');
});

test('HomeLoading: the skeleton', async ({ page }) => {
  // Hold back IndexedDB's open so the inventory stays unread.
  await page.addInitScript(() => {
    const desc = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
    Object.defineProperty(IDBOpenDBRequest.prototype, 'onsuccess', {
      configurable: true,
      get() {
        return desc.get!.call(this);
      },
      set(fn: ((e: Event) => void) | null) {
        desc.set!.call(this, fn && ((e: Event) => setTimeout(() => fn.call(this, e), 60_000)));
      },
    });
  });
  await open(page);
  await expect(page.getByRole('region', { name: 'Loading your food' })).toBeVisible();
  await shot(page, 'home-loading');
});

test('HomeOffline: saved on this phone, recipes need a connection', async ({ page, context }) => {
  await open(page);
  await expect(page.getByRole('region', { name: 'Expired' })).toContainText('Hummus');
  // Let the first sync finish so "Last synced" has a time.
  await page.waitForTimeout(1500);
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Recipes need a connection' })).toBeVisible();
  await shot(page, 'home-offline');
});
