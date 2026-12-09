import { expect, test, type Page } from '@playwright/test';
import type { FakeBackendOptions } from '../backend/fakeBackend';
import { bigPhoto } from '../testPhoto';
import { MILK, PESTO, TOMATOES, UNKNOWN, open, seedBatch, shot } from './addingData';

/**
 * Captures for the side-by-side check against the design canvas (design §11.4),
 * task 28: the scanner, camera blocked, Check your items and its states, the
 * duplicate and discard sheets, Add it yourself and the photo review states.
 * Run with `npm run screens`; PNGs land in `screens/task-28/`. Review aids, not tests.
 */

test.use({ serviceWorkers: 'block' });

/** Waits until the milk from the server is on this phone, so the duplicate shows. */
async function milkSynced(page: Page) {
  await page.goto('/inventory');
  await expect(page.getByText('Semi-skimmed milk')).toBeVisible();
}

test('CameraDenied', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await open(page, '/scan');
  await expect(
    page.getByRole('heading', { name: 'Shelf Life can’t use the camera' }),
  ).toBeVisible();
  await shot(page, 'camera-denied');
});

test('ReviewBatch: looked up, one already at home', async ({ page }) => {
  await seedBatch(page, [
    [MILK, 1],
    [TOMATOES, 2],
    [PESTO, 1],
  ]);
  await open(page, '/');
  await milkSynced(page);
  await page.goto('/scan/review');
  await expect(page.getByRole('button', { name: 'Add 4 items' })).toBeEnabled();
  await shot(page, 'review-batch');

  await page.getByRole('button', { name: 'Add 4 items' }).click();
  await expect(page.getByRole('dialog', { name: 'You already have this milk' })).toBeVisible();
  await shot(page, 'duplicate-check');

  await page.getByRole('button', { name: /Keep it separate/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('status').filter({ hasText: '4 items added' })).toBeVisible();
  await shot(page, 'added-toast');
});

test('ReviewBatchLoading', async ({ page }) => {
  await seedBatch(page, [
    [MILK, 1],
    [TOMATOES, 2],
    [PESTO, 1],
    [UNKNOWN, 1],
  ]);
  await open(page, '/');
  // The last two never answer, so the screen stays mid-lookup.
  await page.route('**/functions/v1/barcode/**', async (route) => {
    const url = route.request().url();
    if (url.includes(PESTO) || url.includes(UNKNOWN)) return;
    await route.fallback();
  });
  await page.goto('/scan/review');
  await expect(page.getByText('Looking up 4 barcodes…')).toBeVisible();
  await shot(page, 'review-batch-loading');
});

test('ReviewNotFound', async ({ page }) => {
  await seedBatch(page, [
    [UNKNOWN, 1],
    [MILK, 1],
    [TOMATOES, 2],
  ]);
  await open(page, '/scan/review');
  await expect(page.getByText('We don’t know this one')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add 4 items' })).toBeEnabled();
  await shot(page, 'review-not-found');
});

test('ReviewOffline', async ({ page }) => {
  await seedBatch(page, [
    [MILK, 1],
    [TOMATOES, 1],
    [UNKNOWN, 1],
  ]);
  const backend = await open(page, '/');
  // Scanned before: milk is in the product cache from an earlier lookup.
  await page.evaluate(async (code) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('shelf-life');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('products', 'readwrite');
      tx.objectStore('products').put({
        barcode: code,
        name: 'Semi-skimmed milk',
        quantity_text: '1 L',
        category: 'milk',
        source: 'open_food_facts',
        fetched_at: '2026-12-01T09:00:00Z',
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }, MILK);
  await page.context().setOffline(true);
  backend.offline = true;
  // No service worker here, so move inside the app rather than reloading.
  await page.evaluate(() => {
    history.pushState(null, '', '/scan/review');
    dispatchEvent(new Event('shelf-life:navigate'));
  });
  await expect(page.getByText('You’re offline', { exact: true })).toBeVisible();
  await shot(page, 'review-offline');
});

test('DiscardConfirm', async ({ page }) => {
  await seedBatch(page, [
    [MILK, 1],
    [TOMATOES, 2],
    [PESTO, 1],
  ]);
  await open(page, '/scan/review');
  await expect(page.getByRole('button', { name: 'Add 4 items' })).toBeEnabled();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('alertdialog', { name: 'Discard 4 scanned items?' })).toBeVisible();
  await shot(page, 'discard-confirm');
});

test('ManualAdd: leftovers with no date', async ({ page }) => {
  await open(page, '/add');
  await page.getByLabel('Name').fill('Leftover curry');
  await page.getByRole('button', { name: 'More quantity' }).click();
  await page.getByLabel('Unit').selectOption('portions');
  await expect(page.getByText(/We’ll estimate about/)).toBeVisible();
  await page.getByLabel('Name').blur();
  await shot(page, 'manual-add');
});

const ITEM = (overrides: Record<string, unknown>) => ({
  brand: null,
  quantity: 400,
  unit: 'g',
  expiry_text: null,
  suggested_location: 'fridge',
  ...overrides,
});

type Handler = NonNullable<FakeBackendOptions['functions']>[string];

async function readPhoto(page: Page, extract: Handler) {
  await open(page, '/photo', { extract });
  await page.getByTestId('library-input').setInputFiles({
    name: 'IMG_0001.png',
    mimeType: 'image/png',
    buffer: await bigPhoto(page, 1200, 900),
  });
}

test('PhotoReview: a date that was hard to read', async ({ page }) => {
  await readPhoto(page, () => ({
    json: {
      items: [
        ITEM({
          name: 'Mature cheddar',
          category: 'hard_cheese',
          expiry_date: '2026-12-22',
          expiry_kind: 'best_before',
          expiry_text: 'BB 22 DEC',
          confidence: { name: 0.95, expiry_date: 0.5 },
        }),
      ],
    },
  }));
  await expect(page.getByRole('heading', { name: 'Check the photo' })).toBeVisible();
  await shot(page, 'photo-review');
});

test('PhotoEstimated: no date on the label', async ({ page }) => {
  await readPhoto(page, () => ({
    json: {
      items: [
        ITEM({
          name: 'Broccoli',
          category: 'vegetables',
          quantity: 1,
          unit: 'head',
          expiry_date: null,
          expiry_kind: 'none',
          confidence: { name: 0.95, expiry_date: 0 },
        }),
      ],
    },
  }));
  await expect(page.getByText('No date on the label')).toBeVisible();
  await shot(page, 'photo-estimated');
});

test('PhotoFailed', async ({ page }) => {
  await readPhoto(page, () => ({ status: 422, json: { error: 'unreadable' } }));
  await expect(page.getByRole('heading', { name: /We couldn’t/ })).toBeVisible();
  await shot(page, 'photo-failed');
});
