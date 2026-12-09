import { expect, test } from '@playwright/test';

test('without a camera, a barcode number can be added to the batch', async ({ page }) => {
  await page.goto('/scan');
  const input = page.getByLabel('Barcode number');
  await input.fill('1234');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/doesn’t look like a barcode/)).toBeVisible();

  await input.fill('96385074');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Done · check 1 item' })).toBeVisible();

  // Closing with a batch asks first (Req 13.7).
  await page.getByRole('button', { name: 'Close' }).click();
  await page
    .getByRole('alertdialog', { name: 'Discard 1 scanned item?' })
    .getByRole('button', { name: 'Discard and close' })
    .click();
  await expect(page).toHaveURL(/\/$/);
});
