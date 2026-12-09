import type { Page } from '@playwright/test';

/** The bottom bar's +, which opens the Add food sheet (task 25). */
export async function openAddFood(page: Page) {
  await page.getByRole('button', { name: 'Add food' }).click();
}

/** + then "Add it yourself": the manual "Add item" form. */
export async function openAddItem(page: Page) {
  await openAddFood(page);
  await page
    .getByRole('dialog', { name: 'Add food' })
    .getByRole('button', { name: /Add it yourself/ })
    .click();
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
