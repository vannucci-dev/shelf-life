import { expect, test } from '@playwright/test';

test('an expiring item shows in Use soon, which also opens from its own URL', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Pantry' }).click();
  await page.getByRole('button', { name: '+ Add item' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('Crackers');
  await sheet.getByLabel('Expiry date').fill('2020-01-15');
  await sheet.getByLabel('Date type').selectOption('best_before');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Crackers' })).toBeVisible();

  await page.getByRole('link', { name: 'Use soon' }).click();
  await expect(page).toHaveURL(/\/use-soon$/);
  const row = page.getByRole('list', { name: 'Use soon items' }).getByRole('listitem');
  await expect(row).toContainText('Crackers');
  await expect(row).toContainText('Past best before');
  await expect(row).toContainText('Pantry');

  // A notification tap loads /use-soon directly.
  await page.goto('/use-soon');
  await expect(page.getByRole('heading', { name: 'Use soon' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Crackers' })).toBeVisible();
});
