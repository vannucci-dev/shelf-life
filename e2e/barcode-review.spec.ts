import { expect, test } from '@playwright/test';

// E2E builds have no backend, so new codes can't be looked up: the user types
// the product in, and the next scan of the same code is answered on the device.
test('an unknown barcode is typed in once, then recognised and restocked', async ({ page }) => {
  const scanAndReview = async () => {
    await page.goto('/scan');
    await page.getByLabel('Type a barcode').fill('96385074');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Review 1 item' }).click();
    await expect(page.getByRole('heading', { name: 'Review scanned items' })).toBeVisible();
    return page.getByRole('listitem', { name: 'Barcode 96385074' });
  };

  let card = await scanAndReview();
  await expect(card.getByText(/Barcode lookup isn’t set up here/)).toBeVisible();
  // No backend, so no photo reading either.
  await expect(card.getByRole('button', { name: 'Photo of front label' })).toHaveCount(0);
  await card.getByLabel('Name').fill('Farm shop eggs');
  await card.getByLabel('Location').selectOption('fridge');
  await card.getByLabel('Quantity').fill('6');
  await page.getByRole('button', { name: 'Add 1 item' }).click();

  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole('tab', { name: 'Fridge' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.row-title', { hasText: 'Farm shop eggs' })).toBeVisible();

  card = await scanAndReview();
  await expect(card.getByText('Your saved details')).toBeVisible();
  await expect(card.getByRole('radio', { name: /\+1 quantity/ })).toBeChecked();
  await expect(card.getByText('(now 7)')).toBeVisible();
  await page.getByRole('button', { name: 'Add 1 item' }).click();

  await expect(page).toHaveURL(/\/inventory$/);
  const rows = page.locator('.inventory-row', { hasText: 'Farm shop eggs' });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('7');
});
