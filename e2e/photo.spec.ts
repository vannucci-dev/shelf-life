import { expect, test, type Page } from '@playwright/test';

/** A large test photo, drawn in the browser so the suite needs no image files. */
async function bigPhoto(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([w, h]) => {
      const canvas = new OffscreenCanvas(w!, h!);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#c33';
      ctx.fillRect(0, 0, w!, h!);
      ctx.fillStyle = '#fff';
      ctx.font = '200px sans-serif';
      ctx.fillText('MILK', 100, 400);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    },
    [width, height],
  );
  return Buffer.from(base64, 'base64');
}

// E2E builds have no backend, so the photo can't be read: the screen resizes it,
// keeps it on show, and offers the manual form instead (Req 2.5).
test('a photo is resized, and without a backend the item is typed in beside it', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Photo' }).click();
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

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('tab', { name: 'Fridge' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.item-name', { hasText: 'Whole milk' })).toBeVisible();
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
