import { expect, test } from '@playwright/test';
import { writeBarcodeVideo } from './fakeBarcodeVideo';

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
  await page.goto('/');
  await page.getByRole('link', { name: 'Scan' }).click();
  await expect(page).toHaveURL(/\/scan$/);
  await expect(page.getByRole('heading', { name: 'Scan barcodes' })).toBeVisible();

  const tray = page.getByRole('list', { name: 'Scanned barcodes' });
  await expect(tray.getByRole('listitem')).toHaveCount(1, { timeout: 15_000 });
  await expect(tray).toContainText(CODE);
  // Chromium on Linux has no BarcodeDetector, so this exercises the zxing-wasm fallback,
  // whose wasm must come from our origin (it's precached for offline use), not a CDN.
  await expect(page.locator('.viewfinder')).toHaveAttribute('data-reader', 'zxing');
  expect(offOrigin).toEqual([]);

  await page.waitForTimeout(1000);
  await expect(page.getByRole('group', { name: `Count of ${CODE}` })).toHaveText(/1/);

  // The batch survives leaving the scanner (until lookup turns it into items).
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole('link', { name: 'Scan' }).click();
  await expect(tray).toContainText(CODE);
});
