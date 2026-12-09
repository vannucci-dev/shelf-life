import { expect, test } from '@playwright/test';
import { openAddItem } from './nav';

test('the Inventory search field finds every entry across locations', async ({ page }) => {
  await page.goto('/inventory');
  for (const [location, name] of [
    ['fridge', 'Milk'],
    ['freezer', 'milk'],
    ['pantry', 'Rice'],
  ] as const) {
    await openAddItem(page);
    const sheet = page.getByRole('dialog', { name: 'Add item' });
    await sheet.getByLabel('Name').fill(name);
    await sheet.getByLabel('Location').selectOption(location);
    await sheet.getByRole('button', { name: 'Add' }).click();
    await expect(sheet).toBeHidden();
  }

  // No Search tab or screen any more: the field sits on Inventory, with no sort control.
  await expect(page.getByRole('link', { name: 'Search' })).toHaveCount(0);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search items' }).fill('MIL');

  await expect(page.getByRole('list', { name: 'Fridge items' })).toContainText('Milk');
  await expect(page.getByRole('list', { name: 'Freezer items' })).toContainText('milk');
  await expect(page.getByText('Rice')).toBeHidden();

  await page.getByRole('tab', { name: 'Freezer' }).click();
  await expect(page.getByRole('tab', { name: 'Freezer' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('list', { name: 'Fridge items' })).toBeHidden();
  await expect(page.getByRole('list', { name: 'Freezer items' })).toContainText('milk');
});
