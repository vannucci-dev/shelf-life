import { expect, type Page } from '@playwright/test';

/** The bottom bar's +, which opens the Add food sheet (task 25). */
export async function openAddFood(page: Page) {
  await page.getByRole('button', { name: 'Add food' }).click();
}

/** + then "Add it yourself": the full-screen form (ManualAdd board, task 28). */
export async function openAddItem(page: Page) {
  await openAddFood(page);
  await page
    .getByRole('dialog', { name: 'Add food' })
    .getByRole('button', { name: /Add it yourself/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Add it yourself' })).toBeVisible();
}

const WHERE = { fridge: 'Fridge', freezer: 'Freezer', pantry: 'Pantry', spice_rack: 'Spices' };
const ADD_TO = { fridge: 'Fridge', freezer: 'Freezer', pantry: 'Pantry', spice_rack: 'Spice rack' };

export interface ManualItem {
  name: string;
  location?: keyof typeof WHERE;
  /** Typed over the stepper's 1; '' leaves the quantity unset. */
  quantity?: string;
  unit?: string;
  /** A date from the pack; without one the item has no date (or an estimate). */
  date?: { kind: 'use_by' | 'best_before'; value: string };
}

/**
 * Fills Add it yourself and adds the item. Call `openAddItem` first, or pass
 * `open: true` to start from the bottom bar. Ends back on the screen it started from.
 */
export async function addManually(page: Page, item: ManualItem, open = true) {
  if (open) await openAddItem(page);
  const location = item.location ?? 'fridge';
  await page.getByLabel('Name').fill(item.name);
  if (item.quantity !== undefined)
    await page.getByRole('textbox', { name: 'Quantity' }).fill(item.quantity);
  if (item.unit) await page.getByLabel('Unit').selectOption(item.unit);
  await page.getByRole('button', { name: WHERE[location], exact: true }).click();
  if (item.date) {
    const label = item.date.kind === 'use_by' ? 'Use by' : 'Best before';
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.getByLabel(`${label} date`).fill(item.date.value);
  }
  await page.getByRole('button', { name: `Add to ${ADD_TO[location]}` }).click();
  await expect(page.getByRole('heading', { name: 'Add it yourself' })).toBeHidden();
}

/** + then "Scan barcode". */
export async function openScanner(page: Page) {
  await openAddFood(page);
  await page
    .getByRole('dialog', { name: 'Add food' })
    .getByRole('button', { name: /Scan barcode/ })
    .click();
}

/** + then "Use a photo". */
export async function openPhoto(page: Page) {
  await openAddFood(page);
  await page
    .getByRole('dialog', { name: 'Add food' })
    .getByRole('button', { name: /Use a photo/ })
    .click();
}
