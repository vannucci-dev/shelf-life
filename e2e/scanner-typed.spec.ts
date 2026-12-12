import { expect, test } from '@playwright/test';

test('without a camera, a barcode number opens the item sheet', async ({ page }) => {
  await page.goto('/scan');
  const input = page.getByLabel('Barcode number');
  await input.fill('1234');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/doesn’t look like a barcode/)).toBeVisible();

  await input.fill('96385074');
  await input.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Barcode 96385074' });
  await expect(sheet.getByLabel('What is it?')).toBeVisible();

  // Skipping adds nothing, and Close then leaves without asking.
  await sheet.getByRole('button', { name: 'Skip this scan' }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/$/);
});
