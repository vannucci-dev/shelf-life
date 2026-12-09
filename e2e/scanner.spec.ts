import { expect, test } from '@playwright/test';
import { writeBarcodeVideo } from './fakeBarcodeVideo';
import { openScanner } from './nav';

const CODE = '5000159484695';

// Chromium's fake camera plays a generated video of one EAN-13 barcode.
test.use({
  permissions: ['camera'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${writeBarcodeVideo(CODE)}`,
    ],
  },
});

test('scans a code into the batch once, however long it stays in view', async ({ page }) => {
  const offOrigin: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost')) offOrigin.push(r.url());
  });
  await page.goto('/inventory');
  await openScanner(page);
  await expect(page).toHaveURL(/\/scan$/);
  await expect(page.getByRole('heading', { name: 'Scan barcodes' })).toBeVisible();

  await expect(page.getByRole('button', { name: 'Done · check 1 item' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByRole('status').filter({ hasText: 'Scanned. 1 in this batch' }),
  ).toBeVisible();
  // Chromium on Linux has no BarcodeDetector, so this exercises the zxing-wasm fallback,
  // whose wasm must come from our origin (it's precached for offline use), not a CDN.
  await expect(page.getByLabel('Camera preview')).toHaveAttribute('data-reader', 'zxing');
  expect(offOrigin).toEqual([]);

  // Still one after a second in view.
  await page.waitForTimeout(1000);
  await expect(page.getByRole('button', { name: 'Done · check 1 item' })).toBeVisible();

  // Done hands the batch to Check your items.
  await page.getByRole('button', { name: 'Done · check 1 item' }).click();
  await expect(page).toHaveURL(/\/scan\/review$/);
  await expect(page.getByRole('listitem', { name: `Barcode ${CODE}` })).toBeVisible();
});
