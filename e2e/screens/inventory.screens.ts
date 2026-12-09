import { expect, test, type Page } from '@playwright/test';
import { fakeBackend } from '../backend/fakeBackend';
import { BOARD_DATE, seedSamples } from './sampleData';

/**
 * Captures for the side-by-side check against the design canvas (design §11.4),
 * task 27: Inventory, InventoryEmpty, ItemDetail and ItemUsedUp. Run with
 * `npm run screens`; PNGs land in `screens/task-27/`. Review aids, not tests.
 */

test.use({ serviceWorkers: 'block' });

async function open(page: Page, only?: readonly string[]) {
  await page.clock.setFixedTime(BOARD_DATE);
  const backend = await fakeBackend(page);
  seedSamples(backend, only);
  await page.goto('/inventory');
  await page.evaluate(() => document.fonts.ready);
  return backend;
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `screens/task-27/${name}.png` });
}

test('Inventory: search, the location control and All grouped by location', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('list', { name: 'Fridge items' })).toContainText('added by Alex');
  await shot(page, 'inventory');
});

test('Inventory: one location', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Fridge' }).click();
  await expect(page.getByRole('list', { name: 'Fridge items' })).toContainText('Milk');
  await shot(page, 'inventory-fridge');
});

test('InventoryEmpty', async ({ page }) => {
  await open(page, []);
  await expect(page.getByRole('region', { name: 'Nothing here yet' })).toBeVisible();
  await shot(page, 'inventory-empty');
});

test('ItemDetail: Milk, added by Alex', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /^Milk/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Milk' });
  await expect(sheet).toContainText('Added by Alex');
  await shot(page, 'item-detail');
});

test('ItemUsedUp: the "finished?" sheet at zero', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /^Milk/ }).click();
  await page
    .getByRole('dialog', { name: 'Milk' })
    .getByRole('button', { name: 'One less Milk' })
    .click();
  await expect(page.getByRole('alertdialog', { name: 'Milk is finished?' })).toBeVisible();
  await shot(page, 'item-used-up');
});
