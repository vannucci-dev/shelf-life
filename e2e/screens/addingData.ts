import { USER, fakeBackend, type FakeBackendOptions } from '../backend/fakeBackend';
import type { Page } from '@playwright/test';
import { BOARD_DATE } from './sampleData';

/** Shared set-up for task 28's screen captures: barcodes, the fake lookup and the batch. */

export const MILK = '5012345678900';
export const TOMATOES = '5000159484695';
export const PESTO = '8001234567896';
export const UNKNOWN = '5012345678917';

const PRODUCTS: Record<string, { name: string; quantity_text: string; category: string }> = {
  [MILK]: { name: 'Semi-skimmed milk', quantity_text: '1 L', category: 'milk' },
  [TOMATOES]: { name: 'Chopped tomatoes', quantity_text: '400 g tins', category: 'tinned_food' },
  [PESTO]: { name: 'Basil pesto', quantity_text: '190 g jar', category: 'pesto' },
};

const barcodeFunction: FakeBackendOptions['functions'] = {
  barcode: (_call, code) =>
    PRODUCTS[code]
      ? {
          json: {
            product: {
              barcode: code,
              ...PRODUCTS[code],
              brand: null,
              source: 'open_food_facts',
              fetched_at: '2026-12-01T09:00:00Z',
            },
          },
        }
      : { status: 404, json: { error: 'not found' } },
};

/** The milk already in the fridge, from the same barcode (DuplicateCheck board). */
function seedMilk(backend: Awaited<ReturnType<typeof fakeBackend>>) {
  const at = new Date('2026-12-05T12:00:00').toISOString();
  backend.insertRemote('items', {
    id: '5a3e0c1d-0000-4000-8000-000000000101',
    owner_id: USER.id,
    name: 'Semi-skimmed milk',
    location: 'fridge',
    product_id: MILK,
    quantity: 1,
    unit: 'L',
    expiry_date: '2026-12-12',
    effective_expiry: '2026-12-12',
    expiry_kind: 'use_by',
    source: 'barcode',
    status: 'active',
    created_at: at,
    updated_at: at,
    deleted_at: null,
    field_updated_at: Object.fromEntries(
      [
        'name',
        'location',
        'product_id',
        'quantity',
        'unit',
        'expiry_date',
        'effective_expiry',
        'expiry_kind',
        'source',
        'status',
      ].map((f) => [f, at]),
    ),
  });
}

/** Puts scanned codes in the batch, as the scanner leaves them. */
export async function seedBatch(page: Page, entries: readonly [code: string, count: number][]) {
  const tray = entries.map(([code, count], i) => ({
    code,
    count,
    scannedAt: new Date(BOARD_DATE.getTime() + i * 1000).toISOString(),
    source: 'camera',
  }));
  await page.addInitScript((value) => {
    sessionStorage.setItem('shelf-life:scan-tray', value);
  }, JSON.stringify(tray));
}

export async function open(page: Page, path: string, functions = barcodeFunction) {
  await page.clock.setFixedTime(BOARD_DATE);
  const backend = await fakeBackend(page, { functions });
  seedMilk(backend);
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
  return backend;
}

export async function shot(page: Page, name: string) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `screens/task-28/${name}.png` });
}
