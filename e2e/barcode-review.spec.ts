import { expect, test } from '@playwright/test';

// E2E builds have no backend, so new codes can't be looked up: the user says
// what it is right after the scan, and the next scan of the same code is
// answered on the device and added to the item already at home.
test('an unknown barcode is named once, then recognised and restocked', async ({ page }) => {
  const scan = async () => {
    await page.goto('/scan');
    await page.getByLabel('Barcode number').fill('96385074');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    return page.getByRole('dialog');
  };

  let sheet = await scan();
  await expect(sheet.getByText(/We don’t know this barcode/)).toBeVisible();
  // No backend, so no photo reading either.
  await expect(sheet.getByRole('button', { name: 'Photo of label' })).toHaveCount(0);
  await sheet.getByLabel('What is it?').fill('Farm shop eggs');
  await sheet.getByRole('button', { name: 'Fridge' }).click();
  // Eggs have a usual shelf life, so the date starts as an estimate.
  await expect(sheet.getByRole('note')).toContainText('Estimated: good until');
  await sheet.getByRole('button', { name: 'Add and scan next' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added Farm shop eggs' })).toBeVisible();
  await page.getByRole('button', { name: 'Done · 1 item added' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('status').filter({ hasText: '1 item added' })).toBeVisible();

  sheet = await scan();
  await expect(sheet).toContainText('your saved name');
  const home = sheet.getByRole('group', { name: 'Already at home' });
  await expect(home).toContainText('You already have these eggs');
  await expect(home.getByRole('button', { name: /Add to it/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await sheet.getByRole('button', { name: 'Add to it and scan next' }).click();
  // Wait for the save to finish before leaving, or the restock can be lost.
  await expect(page.getByRole('button', { name: 'Done · 1 item added' })).toBeVisible();

  await page.goto('/inventory');
  const rows = page.locator('.inventory-row', { hasText: 'Farm shop eggs' });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('2');
});
