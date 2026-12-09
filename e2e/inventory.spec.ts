import { expect, test } from '@playwright/test';
import { openAddItem } from './nav';

test('add an item, use it up from its detail sheet, and it leaves the list', async ({ page }) => {
  await page.goto('/inventory');
  await expect(page.getByRole('region', { name: 'Nothing here yet' })).toBeVisible();
  await openAddItem(page);

  const sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('Eggs');
  await sheet.getByLabel('Quantity').fill('1');
  await sheet.getByLabel('Expiry date').fill('2099-01-15');
  await sheet.getByLabel('Date type').selectOption('use_by');
  await sheet.getByRole('button', { name: 'Add' }).click();

  const row = page.getByRole('listitem').filter({ hasText: 'Eggs' });
  await expect(row).toContainText('Jan 2099');
  await row.getByRole('button').click();

  const detail = page.getByRole('dialog', { name: 'Eggs' });
  await expect(detail).toContainText('15 Jan 2099 on the pack');
  await detail.getByRole('button', { name: 'One less Eggs' }).click();
  const prompt = page.getByRole('alertdialog', { name: 'Eggs is finished?' });
  await prompt.getByRole('button', { name: 'Used it up' }).click();

  await expect(page.getByText('Eggs marked as used up')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Nothing here yet' })).toBeVisible();
});

test('move an item to the freezer and it survives a reload', async ({ page }) => {
  await page.goto('/inventory');
  await openAddItem(page);
  await page.getByRole('dialog').getByLabel('Name').fill('Bread');
  await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();

  await page.getByRole('button', { name: /^Bread/ }).click();
  await page.getByRole('dialog', { name: 'Bread' }).getByRole('button', { name: /Where/ }).click();
  await page
    .getByRole('dialog', { name: 'Move Bread' })
    .getByRole('button', { name: 'Freezer' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Bread' })).toContainText(/Where\s*Freezer/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: 'Freezer items' })).toContainText('Bread');

  await page.reload();
  await page.getByRole('tab', { name: 'Fridge' }).click();
  await expect(page.getByText('Nothing in the fridge yet.')).toBeVisible();
  await page.getByRole('tab', { name: 'Freezer' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Bread' })).toBeVisible();
});
