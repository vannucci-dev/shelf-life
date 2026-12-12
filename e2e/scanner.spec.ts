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

test('opens the item sheet once for a code, however long it stays in view', async ({ page }) => {
  const offOrigin: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost')) offOrigin.push(r.url());
  });
  await page.goto('/inventory');
  await openScanner(page);
  await expect(page).toHaveURL(/\/scan$/);
  await expect(page.getByRole('heading', { name: 'Scan barcodes' })).toBeVisible();

  const sheet = page.getByRole('dialog', { name: /^Barcode 5 000159 484695/ });
  await expect(sheet).toBeVisible({ timeout: 15_000 });
  // Chromium on Linux has no BarcodeDetector, so this exercises the zxing-wasm fallback,
  // whose wasm must come from our origin (it's precached for offline use), not a CDN.
  await expect(page.getByLabel('Camera preview')).toHaveAttribute('data-reader', 'zxing');
  expect(offOrigin).toEqual([]);

  await sheet.getByLabel('What is it?').fill('Chopped tomatoes');
  await sheet.getByRole('button', { name: 'Add and scan next' }).click();
  await expect(page.getByRole('status').filter({ hasText: '1 item so far' })).toBeVisible();

  // The code is still in view: no second sheet.
  await page.waitForTimeout(1000);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Done · 1 item added' }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.locator('.inventory-row', { hasText: 'Chopped tomatoes' })).toHaveCount(1);
});
