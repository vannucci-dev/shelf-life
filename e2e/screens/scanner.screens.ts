import { expect, test } from '@playwright/test';
import { writeBarcodeVideo } from '../fakeBarcodeVideo';
import { TOMATOES, open, shot } from './addingData';

/** Task 28's Scanner board, with Chromium's fake camera showing a barcode. */

test.use({
  serviceWorkers: 'block',
  permissions: ['camera'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${writeBarcodeVideo(TOMATOES)}`,
    ],
  },
});

test('Scanner: the item sheet over the camera', async ({ page }) => {
  await open(page, '/scan');
  const sheet = page.getByRole('dialog', { name: 'Chopped tomatoes' });
  await expect(sheet.getByRole('note')).toBeVisible({ timeout: 15_000 });
  await shot(page, 'scanner');
});
