import { expect, test } from '@playwright/test';
import { addManually } from './nav';

test('Home splits due and expired items, and opens from /use-soon', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Your kitchen is empty' })).toBeVisible();

  await page.getByRole('button', { name: 'Add it yourself' }).click();
  await addManually(
    page,
    { name: 'Crackers', location: 'pantry', date: { kind: 'best_before', value: '2020-01-15' } },
    false,
  );

  // Long past its best-before date, so it is expired, not something to cook.
  const expired = page.getByRole('region', { name: 'Expired' });
  await expect(expired).toContainText('Crackers');
  await expect(expired).toContainText('Pantry');
  await expect(page.getByRole('region', { name: '1 of 5 items added' })).toBeVisible();

  const soon = new Date();
  soon.setDate(soon.getDate() + 1);
  const iso = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
  await addManually(page, { name: 'Milk', date: { kind: 'use_by', value: iso } });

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
