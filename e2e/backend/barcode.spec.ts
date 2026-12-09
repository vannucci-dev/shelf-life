import { expect, test } from '@playwright/test';
import { writeBarcodeVideo } from '../fakeBarcodeVideo';
import { bigPhoto } from '../testPhoto';
import { FAKE_SUPABASE_URL, fakeBackend } from './fakeBackend';
import { openScanner } from '../nav';

const CODE = '5000159484695';

// Chromium's fake camera plays a generated video of one EAN-13 barcode.
test.use({
  serviceWorkers: 'block',
  permissions: ['camera'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${writeBarcodeVideo(CODE)}`,
    ],
  },
});

// Req 3: scan with the camera, the product is looked up through our barcode
// function (Open Food Facts behind it, faked here), the date is read from a
// photo, and the item is added.
test('scan a barcode, the product is looked up, the date read from a photo, and it is added', async ({
  page,
}) => {
  const backend = await fakeBackend(page, {
    functions: {
      barcode: (_call, code) => ({
        json: {
          product: {
            barcode: code,
            name: 'Baked beans',
            brand: 'Example Foods',
            quantity_text: '415 g',
            category: 'canned',
            source: 'open_food_facts',
            fetched_at: '2026-12-01T09:00:00Z',
          },
        },
      }),
      extract: () => ({
        json: {
          date: {
            expiry_date: '2027-03-14',
            expiry_kind: 'best_before',
            expiry_text: 'BEST BEFORE 14 MAR 2027',
            confidence: 0.95,
          },
        },
      }),
    },
  });
  const elsewhere: string[] = [];
  page.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith('http://localhost') && !url.startsWith(FAKE_SUPABASE_URL)) {
      elsewhere.push(url);
    }
  });

  await page.goto('/inventory');
  await openScanner(page);
  await page.getByRole('button', { name: 'Done · check 1 item' }).click({ timeout: 15_000 });

  await expect(page.getByRole('heading', { name: 'Check your items' })).toBeVisible();
  const card = page.getByRole('listitem', { name: `Barcode ${CODE}` });
  await expect(card).toContainText('Baked beans');
  await expect(card).toContainText('415 g · Open Food Facts');

  await card.getByRole('button', { name: /Add date/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Baked beans' });
  const chooser = page.waitForEvent('filechooser');
  await sheet.getByRole('button', { name: 'Photo of the date' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'IMG_0002.png',
    mimeType: 'image/png',
    buffer: await bigPhoto(page, 2000, 1500),
  });
  await expect(sheet.getByLabel('Best before date')).toHaveValue('2027-03-14');
  await sheet.getByRole('button', { name: 'Save date' }).click();
  await expect(card.getByRole('button', { name: /Best before Mar 2027/ })).toBeVisible();

  await page.getByRole('button', { name: 'Add 1 item' }).click();
  await expect(page.getByRole('status').filter({ hasText: '1 item added' })).toBeVisible();
  // Back where scanning started.
  await expect(page).toHaveURL(/\/inventory$/);
  const row = page.locator('.inventory-row', { hasText: 'Baked beans' });
  await expect(row).toContainText('Best before 14 Mar 2027');

  expect(backend.calls.map((c) => c.name)).toEqual(['barcode', 'extract']);
  const extract = backend.calls[1]!.body as { mode: string; image: string };
  expect(extract.mode).toBe('date');
  // Resized to a JPEG on the phone before it is sent.
  expect(Buffer.from(extract.image, 'base64').subarray(0, 3)).toEqual(
    Buffer.from([0xff, 0xd8, 0xff]),
  );
  expect(elsewhere).toEqual([]);
});
