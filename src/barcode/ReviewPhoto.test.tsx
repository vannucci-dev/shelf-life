import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import type { Product } from '../domain';
import type { ExtractRemote } from '../photo/remote';
import { batchTray } from '../scanner/batchTray';
import { testRepository } from '../test/repository.ts';
import type { BarcodeRemote } from './remote';

// jsdom can't decode images or draw on a canvas; the resizing is covered in e2e.
vi.mock('../photo/prepareImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../photo/prepareImage')>()),
  prepareImage: vi.fn(async () => ({
    blob: new Blob(['jpeg'], { type: 'image/jpeg' }),
    width: 1568,
    height: 1176,
  })),
}));

const BEANS = '5000157024671';
const MYSTERY = '96385074';
const BEANS_PRODUCT: Product = {
  barcode: BEANS,
  name: 'Baked Beans',
  quantity_text: '415 g',
  category: 'tinned_food',
  source: 'open_food_facts',
  fetched_at: '2026-12-01T10:00:00.000Z',
};

let repo: Repository;

const barcode: BarcodeRemote = {
  lookup: async (code) =>
    code === BEANS ? { status: 'found', product: BEANS_PRODUCT } : { status: 'not_found' },
};

function open(extract: ExtractRemote) {
  window.history.replaceState(null, '', '/scan/review');
  render(<App repository={repo} auth={null} sync={null} barcode={barcode} extract={extract} />);
}

function snap(container: HTMLElement, button: string) {
  // Each photo button opens the file input right after it.
  const input = within(container).getByRole('button', { name: button }).nextElementSibling!;
  fireEvent.change(input, { target: { files: [new File(['x'], 'date.jpg')] } });
}

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  repo = testRepository();
  batchTray.clear();
});

describe('Photos on Check your items', () => {
  it('reads the date from a photo (Req 9.2, design §4.2 step 5)', async () => {
    batchTray.add(BEANS, 'typed');
    const extract = {
      extract: vi.fn(async () => ({
        status: 'ok',
        date: {
          expiry_date: '2028-03-31',
          expiry_kind: 'best_before',
          expiry_text: 'BBE MAR 2028',
          confidence: 0.92,
        },
      })),
    } as unknown as ExtractRemote;
    open(extract);

    const card = await screen.findByRole('listitem', { name: `Barcode ${BEANS}` });
    fireEvent.click(await within(card).findByRole('button', { name: /Add date/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    snap(sheet, 'Photo of the date');

    await within(sheet).findByText('Read “BBE MAR 2028”.');
    expect(extract.extract).toHaveBeenCalledWith('date', expect.any(Blob));
    expect(within(sheet).getByLabelText('Best before date')).toHaveValue('2028-03-31');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save date' }));
    expect(within(card).getByRole('button', { name: /Best before Mar 2028/ })).toBeVisible();
  });

  it('says when a date photo could not be read, and changes nothing', async () => {
    batchTray.add(BEANS, 'typed');
    open({ extract: vi.fn(async () => ({ status: 'rate_limited' })) } as unknown as ExtractRemote);
    const card = await screen.findByRole('listitem', { name: `Barcode ${BEANS}` });
    fireEvent.click(await within(card).findByRole('button', { name: /Add date/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    snap(sheet, 'Photo of the date');
    await within(sheet).findByText(/a lot of photos/);
    expect(within(sheet).getByLabelText('Best before date')).toHaveValue('');
    expect(within(sheet).getByRole('button', { name: 'Save date' })).toBeDisabled();
  });

  it('fills an unknown code from a label photo and remembers it (Req 9.3)', async () => {
    batchTray.add(MYSTERY, 'typed');
    const extract = {
      extract: vi.fn(async () => ({
        status: 'ok',
        items: [
          {
            name: 'Oat drink',
            brand: 'Oatly',
            category: 'milk',
            quantity: 1,
            unit: 'L',
            expiry_date: null,
            expiry_kind: 'none',
            expiry_text: null,
            suggested_location: 'pantry',
            confidence: { name: 0.9, expiry_date: 0 },
          },
        ],
      })),
    } as unknown as ExtractRemote;
    open(extract);

    const card = await screen.findByRole('listitem', { name: `Barcode ${MYSTERY}` });
    await within(card).findByText('We don’t know this one');
    snap(card, 'Photo of label');
    await within(card).findByText(/Filled in from the label/);
    expect(extract.extract).toHaveBeenCalledWith('items', expect.any(Blob));
    expect(within(card).getByLabelText('What is it?')).toHaveValue('Oat drink');
    expect(within(card).getByLabelText('Location for Oat drink')).toHaveValue('pantry');

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await repo.overrides.get(MYSTERY)).toMatchObject({ name: 'Oat drink' });
  });
});
