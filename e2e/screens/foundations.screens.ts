import { expect, test, type Page } from '@playwright/test';
import { fakeBackend } from '../backend/fakeBackend';
import { openAddFood } from '../nav';
import { BOARD_DATE, seedSamples } from './sampleData';

/**
 * Captures for the side-by-side check against the design canvas (design §11.4),
 * task 25: the shared header and bottom bar (Main board) and the Add food sheet
 * (AddItem board), plus the restyled Inventory and item sheet that adopt them.
 * Run with `npm run screens`; PNGs land in `screens/`. Review aids, not tests.
 */

test.use({ serviceWorkers: 'block' });

async function open(page: Page, path: string) {
  // Only Date is fixed; timers still run, so sync and the UI behave normally.
  await page.clock.setFixedTime(BOARD_DATE);
  const backend = await fakeBackend(page);
  seedSamples(backend);
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
  return backend;
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `screens/task-25/${name}.png` });
}

test('Main: Home with the header and bottom bar', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByRole('region', { name: 'Use within 3 days' })).toContainText('Milk');
  await shot(page, 'main-home');
});

test('AddItem: the Add food sheet', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByRole('region', { name: 'Use within 3 days' })).toContainText('Milk');
  await openAddFood(page);
  await expect(page.getByRole('dialog', { name: 'Add food' })).toContainText('Alex at 09:14');
  await shot(page, 'add-food');
});

test('Inventory with the header, location control and rows', async ({ page }) => {
  await open(page, '/inventory');
  await expect(page.getByRole('list', { name: 'Fridge items' })).toContainText('Added by Alex');
  await shot(page, 'inventory');
});

test('An item in the bottom sheet', async ({ page }) => {
  await open(page, '/inventory');
  await page.getByRole('button', { name: /Milk/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Edit Milk' })).toBeVisible();
  await shot(page, 'item-sheet');
});

test('Recipes and Settings in the shared header', async ({ page }) => {
  await open(page, '/recipes');
  await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible();
  await shot(page, 'recipes');
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await shot(page, 'settings');
});
