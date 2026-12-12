import { expect, test, type Page } from '@playwright/test';
import type { FakeBackendOptions } from '../backend/fakeBackend';
import { bigPhoto } from '../testPhoto';
import { MILK, TOMATOES, UNKNOWN, open, shot } from './addingData';

/**
 * Captures for the side-by-side check against the design canvas (design §11.4),
 * task 28: the scanner, camera blocked, the item sheet after a scan (estimate,
 * already at home, not found), Add it yourself and the photo review states.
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

/** The scanner with the camera blocked, so a typed barcode opens the item sheet. */
async function scanTyped(page: Page, code: string) {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    history.pushState(null, '', '/scan');
    dispatchEvent(new Event('shelf-life:navigate'));
  });
  await page.getByLabel('Barcode number').fill(code);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  return page.getByRole('dialog');
}

test('ScanSheet: found, with an estimated date', async ({ page }) => {
  await open(page, '/');
  const sheet = await scanTyped(page, TOMATOES);
  await expect(sheet.getByRole('note')).toContainText('Estimated: good until');
  await shot(page, 'scan-sheet-estimate');
});

test('ScanSheet: already at home with a different date', async ({ page }) => {
  await open(page, '/');
  await milkSynced(page);
  const sheet = await scanTyped(page, MILK);
  await expect(sheet.getByRole('group', { name: 'Already at home' })).toContainText(
    'The dates differ',
  );
  await shot(page, 'scan-sheet-duplicate');
});

test('ScanSheet: not found', async ({ page }) => {
  await open(page, '/');
  const sheet = await scanTyped(page, UNKNOWN);
  await expect(sheet.getByText(/We don’t know this barcode/)).toBeVisible();
  await shot(page, 'scan-sheet-not-found');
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
