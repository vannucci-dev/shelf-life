import { expect, test } from '@playwright/test';
import { bigPhoto } from './testPhoto';
import { openPhoto } from './nav';

// E2E builds have no backend, so the photo can't be read: the screen resizes it,
// keeps it on show, and offers the manual form instead (Req 2.5).
test('a photo is resized, and without a backend the item is typed in beside it', async ({
  page,
}) => {
  await page.goto('/inventory');
  await openPhoto(page);
  await expect(page).toHaveURL(/\/photo$/);
  await expect(page.getByRole('heading', { name: 'Add from a photo' })).toBeVisible();

  const buffer = await bigPhoto(page, 4032, 3024);
  await page.getByTestId('library-input').setInputFiles({
    name: 'IMG_0001.png',
    mimeType: 'image/png',
    buffer,
  });

  const preview = page.getByRole('img', { name: 'Your photo' });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('data-width', '1568');
  await expect(preview).toHaveAttribute('data-height', '1176');
  await expect(page.getByRole('alert')).toContainText('Photo reading isn’t set up here');

  const card = page.getByRole('listitem', { name: 'Draft 1' });
  await card.getByLabel('Name').fill('Whole milk');
  await card.getByLabel('Type').selectOption('milk');
  await expect(card.getByLabel('Date type')).toHaveValue('estimated');
  await page.getByRole('button', { name: 'Add 1 item' }).click();

  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole('tab', { name: 'Fridge' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.row-title', { hasText: 'Whole milk' })).toBeVisible();
});

test('a file that is not a photo is explained', async ({ page }) => {
  await page.goto('/photo');
  await page.getByTestId('library-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not a photo'),
  });
  await expect(page.getByRole('alert')).toContainText('doesn’t look like a photo');
});
