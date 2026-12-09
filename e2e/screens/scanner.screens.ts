import { expect, test } from '@playwright/test';
import { writeBarcodeVideo } from '../fakeBarcodeVideo';
import { MILK, PESTO, TOMATOES, open, seedBatch, shot } from './addingData';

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

test('Scanner: scanning into a batch', async ({ page }) => {
  await seedBatch(page, [
    [MILK, 1],
    [PESTO, 1],
  ]);
  await open(page, '/scan');
  await expect(
    page.getByRole('status').filter({ hasText: 'Scanned. 3 in this batch' }),
  ).toBeVisible({ timeout: 15_000 });
  await shot(page, 'scanner');
});
