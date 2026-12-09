import { expect, test } from '@playwright/test';
import { openAddItem } from './nav';

test('search finds items across locations and groups duplicates', async ({ page }) => {
  await page.goto('/inventory');
  for (const [tab, name] of [
    ['Fridge', 'Milk'],
    ['Freezer', 'milk'],
    ['Pantry', 'Rice'],
  ] as const) {
    await page.getByRole('tab', { name: tab }).click();
    await openAddItem(page);
    const sheet = page.getByRole('dialog', { name: 'Add item' });
    await sheet.getByLabel('Name').fill(name);
    await sheet.getByRole('button', { name: 'Add' }).click();
    await expect(sheet).toBeHidden();
  }

  await page.getByRole('link', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search$/);
  await page.getByRole('searchbox', { name: 'Search items' }).fill('MIL');

  const group = page.getByRole('list', { name: 'Milk · 2 entries' });
  await expect(group.getByRole('listitem')).toHaveCount(2);
  await expect(group).toContainText('Fridge');
  await expect(group).toContainText('Freezer');
  await expect(page.getByText('Rice')).toBeHidden();
});
