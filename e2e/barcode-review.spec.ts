import { expect, test } from '@playwright/test';

// E2E builds have no backend, so new codes can't be looked up: the user says
// what it is, and the next scan of the same code is answered on the device.
test('an unknown barcode is named once, then recognised and restocked', async ({ page }) => {
  const scanAndCheck = async () => {
    await page.goto('/scan');
    await page.getByLabel('Barcode number').fill('96385074');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Done · check 1 item' }).click();
    await expect(page.getByRole('heading', { name: 'Check your items' })).toBeVisible();
    return page.getByRole('listitem', { name: 'Barcode 96385074' });
  };

  let card = await scanAndCheck();
  await expect(card.getByText('We don’t know this one')).toBeVisible();
  // No backend, so no photo reading either.
  await expect(card.getByRole('button', { name: 'Photo of label' })).toHaveCount(0);
  await card.getByLabel('What is it?').fill('Farm shop eggs');
  await card.getByLabel('Location for Farm shop eggs').selectOption('fridge');
  await page.getByRole('button', { name: 'Add 1 item' }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('status').filter({ hasText: '1 item added' })).toBeVisible();

  card = await scanAndCheck();
  await expect(card).toContainText('Farm shop eggs');
  await expect(card).toContainText('your saved name');
  await expect(card.getByRole('button', { name: 'Already in your Fridge' })).toBeVisible();
  await page.getByRole('button', { name: 'Add 1 item' }).click();
  const sheet = page.getByRole('dialog', { name: 'You already have these eggs' });
  await expect(sheet).toContainText('Becomes 2');
  await sheet.getByRole('button', { name: /Add to the one I have/ }).click();
  // Wait for the save to finish before leaving, or the restock can be lost.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('status').filter({ hasText: '1 item added' })).toBeVisible();

  await page.goto('/inventory');
  const rows = page.locator('.inventory-row', { hasText: 'Farm shop eggs' });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('2');
});
