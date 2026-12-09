import { expect, test } from '@playwright/test';
import { bigPhoto } from './testPhoto';
import { openPhoto } from './nav';

// E2E builds have no backend, so the photo can't be read: the screen resizes it,
// says so, and offers Add it yourself with the photo beside the form (Req 2.5).
test('a photo is resized, and without a backend the item is added by hand beside it', async ({
  page,
}) => {
  await page.goto('/inventory');
  await openPhoto(page);
  await expect(page).toHaveURL(/\/photo$/);
  await expect(page.getByRole('heading', { name: 'Use a photo' })).toBeVisible();

  const buffer = await bigPhoto(page, 4032, 3024);
  await page.getByTestId('library-input').setInputFiles({
    name: 'IMG_0001.png',
    mimeType: 'image/png',
    buffer,
  });

  const alert = page.getByRole('alert');
  await expect(alert).toContainText('We couldn’t read this one');
  await expect(alert).toContainText('Photo reading isn’t set up here');
  const preview = alert.getByRole('img', { name: 'Your photo' });
  await expect(preview).toHaveAttribute('data-width', '1568');
  await expect(preview).toHaveAttribute('data-height', '1176');

  await page.getByRole('button', { name: 'Add it yourself' }).click();
  await expect(page.getByRole('img', { name: 'Your photo' })).toBeVisible();
  await page.getByLabel('Name').fill('Whole milk');
  // No date: estimated from the kind of food.
  await expect(page.getByText(/We’ll estimate about 7 days/)).toBeVisible();
  await page.getByRole('button', { name: 'Add to Fridge' }).click();

  await expect(page).toHaveURL(/\/inventory$/);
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
