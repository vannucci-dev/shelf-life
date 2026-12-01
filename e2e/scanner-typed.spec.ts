import { expect, test } from '@playwright/test';

test('without a camera, a barcode can be typed into the batch', async ({ page }) => {
  await page.goto('/scan');
  const input = page.getByLabel('Type a barcode');
  await input.fill('1234');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/doesn’t look like a barcode/)).toBeVisible();

  await input.fill('96385074');
  await input.press('Enter');
  await expect(page.getByRole('list', { name: 'Scanned barcodes' })).toContainText('96385074');

  await page.getByRole('button', { name: 'Clear batch' }).click();
  await expect(page.getByText(/Scanned barcodes collect here/)).toBeVisible();
});
