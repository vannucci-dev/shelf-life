import { expect, test } from '@playwright/test';
import { openAddItem } from './nav';

test('Home splits due and expired items, and opens from /use-soon', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Your kitchen is empty' })).toBeVisible();

  await page.getByRole('button', { name: 'Add it yourself' }).click();
  let sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('Crackers');
  await sheet.getByLabel('Location').selectOption('pantry');
  await sheet.getByLabel('Expiry date').fill('2020-01-15');
  await sheet.getByLabel('Date type').selectOption('best_before');
  await sheet.getByRole('button', { name: 'Add' }).click();

  // Long past its best-before date, so it is expired, not something to cook.
  const expired = page.getByRole('region', { name: 'Expired' });
  await expect(expired).toContainText('Crackers');
  await expect(expired).toContainText('Pantry');
  await expect(page.getByRole('region', { name: '1 of 5 items added' })).toBeVisible();

  const soon = new Date();
  soon.setDate(soon.getDate() + 1);
  const iso = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
  await openAddItem(page);
  sheet = page.getByRole('dialog', { name: 'Add item' });
  await sheet.getByLabel('Name').fill('Milk');
  await sheet.getByLabel('Expiry date').fill(iso);
  await sheet.getByLabel('Date type').selectOption('use_by');
  await sheet.getByRole('button', { name: 'Add' }).click();

  const hero = page.getByRole('region', { name: 'Use within 3 days' });
  await expect(hero).toContainText('Milk');
  await expect(hero.getByRole('link', { name: 'Find recipes for this' })).toBeVisible();

  await expired.getByRole('button', { name: 'Remove Crackers' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Crackers marked as thrown away' }),
  ).toBeVisible();
  await expect(expired).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(expired).toContainText('Crackers');

  // A notification tap loads /use-soon directly.
  await page.goto('/use-soon');
  await expect(page.getByRole('heading', { level: 1, name: 'Shelf Life' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Use within 3 days' })).toContainText('Milk');
});
