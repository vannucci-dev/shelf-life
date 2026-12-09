import { expect, test } from '@playwright/test';
import { openAddItem } from './nav';

test('an expiring item shows on Home, which also opens from /use-soon', async ({ page }) => {
  await page.goto('/inventory');
  await page.getByRole('tab', { name: 'Pantry' }).click();
  await openAddItem(page);
  const sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('Crackers');
  await sheet.getByLabel('Expiry date').fill('2020-01-15');
  await sheet.getByLabel('Date type').selectOption('best_before');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Crackers' })).toBeVisible();

  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  const row = page.getByRole('list', { name: 'Use soon items' }).getByRole('listitem');
  await expect(row).toContainText('Crackers');
  await expect(row).toContainText('Past best before');
  await expect(row).toContainText('Pantry');

  // A notification tap loads /use-soon directly.
  await page.goto('/use-soon');
  await expect(page.getByRole('heading', { name: 'Use soon' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Crackers' })).toBeVisible();
});
