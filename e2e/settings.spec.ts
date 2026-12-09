import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openAddItem } from './nav';

test('settings save across reloads and export downloads a CSV', async ({ page }) => {
  await page.goto('/inventory');
  await openAddItem(page);
  const sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('Rice, basmati');
  await sheet.getByLabel('Location').selectOption('pantry');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(sheet).toBeHidden();

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const days = page.getByLabel('Expiring soon window (days)');
  await days.fill('5');
  const saved = page.getByRole('status').filter({ hasText: 'Saved' });
  await expect(saved).toBeVisible();
  // Let the first "Saved" clear, so the next one really belongs to the switch.
  await expect(saved).toBeHidden();
  await page.getByRole('switch', { name: 'Keep original photos' }).check();
  await expect(saved).toBeVisible();

  await page.reload();
  await expect(days).toHaveValue('5');
  await expect(page.getByRole('switch', { name: 'Keep original photos' })).toBeChecked();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^shelf-life-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('"Rice, basmati",pantry');
});
