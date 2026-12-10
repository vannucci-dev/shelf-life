import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addManually } from './nav';

test('settings save across reloads and export downloads a CSV', async ({ page }) => {
  await page.goto('/inventory');
  await addManually(page, { name: 'Rice, basmati', location: 'pantry' });

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole('button', { name: /Use soon window/ }).click();
  await page.getByRole('radio', { name: '5 days' }).click();
  await expect(page.getByRole('button', { name: /Use soon window/ })).toContainText('5 days');
  const saved = page.getByRole('status').filter({ hasText: 'Saved' });
  await expect(saved).toBeAttached();
  // Let the first "Saved" clear, so the next one really belongs to the switch.
  await expect(saved).not.toBeAttached();
  await page.getByRole('switch', { name: 'Keep original photos' }).click();
  await expect(page.getByRole('switch', { name: 'Keep original photos' })).toBeChecked();
  await expect(saved).toBeAttached();

  await page.reload();
  await expect(page.getByRole('button', { name: /Use soon window/ })).toContainText('5 days');
  await expect(page.getByRole('switch', { name: 'Keep original photos' })).toBeChecked();

  await page.getByRole('button', { name: 'Export my data' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download a spreadsheet (CSV)' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^shelf-life-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('"Rice, basmati",pantry');
});
