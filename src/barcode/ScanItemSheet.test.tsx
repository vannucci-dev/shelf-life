import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repository } from '../db';
import { addDays, toLocalIsoDate, type Product } from '../domain';
import { RepositoryContext } from '../inventory/repositoryContext';
import { readTextOnDevice } from '../ocr/deviceOcr';
import type { ExtractRemote } from '../photo/remote';
import { testRepository } from '../test/repository';
import type { BarcodeRemote, RemoteLookup } from './remote';
import { ScanItemSheet, type ScanSaved } from './ScanItemSheet';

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
  brand: 'Heinz',
  quantity_text: '415 g',
  category: 'tinned_food',
  source: 'open_food_facts',
  fetched_at: '2026-12-01T10:00:00.000Z',
};

let repo: Repository;
let saved: ReturnType<typeof vi.fn<(s: ScanSaved) => void>>;
let skipped: ReturnType<typeof vi.fn<() => void>>;

function fakeRemote(answers: Record<string, RemoteLookup>): BarcodeRemote {
  return {
    lookup: vi.fn(
      async (code: string): Promise<RemoteLookup> => answers[code] ?? { status: 'not_found' },
    ),
  };
}

const beansRemote = () => fakeRemote({ [BEANS]: { status: 'found', product: BEANS_PRODUCT } });

function open(code: string, remote: BarcodeRemote | null, extract: ExtractRemote | null = null) {
  return render(
    <RepositoryContext.Provider value={repo}>
      <ScanItemSheet
        code={code}
        remote={remote}
        extract={extract}
        onSaved={saved}
        onSkip={skipped}
      />
    </RepositoryContext.Provider>,
  );
}

function snap(container: HTMLElement, button: string) {
  // Each photo button opens the file input right after it.
  const input = within(container).getByRole('button', { name: button }).nextElementSibling!;
  fireEvent.change(input, { target: { files: [new File(['x'], 'photo.jpg')] } });
}

const today = toLocalIsoDate();
const add = () => fireEvent.click(screen.getByRole('button', { name: /scan next$/ }));

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  repo = testRepository();
  saved = vi.fn();
  skipped = vi.fn();
});

afterEach(() => {
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('The sheet after each scan', () => {
  it('fills in a found product with an estimated date to fine-tune (Req 9.1, 9.2, 4.2)', async () => {
    open(BEANS, beansRemote());
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    expect(await within(sheet).findByText('415 g · Open Food Facts')).toBeVisible();
    expect(within(sheet).getByLabelText('Name')).toHaveValue('Baked Beans');
    expect(within(sheet).getByRole('button', { name: 'Pantry' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const estimate = addDays(today, 730);
    expect(within(sheet).getByLabelText('Estimated date')).toHaveValue(estimate);
    expect(within(sheet).getByRole('note')).toHaveTextContent(/^Estimated: good until ~/);
    expect(within(sheet).getByRole('note')).toHaveTextContent('Tinned food in the pantry');

    add();
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ name: 'Baked Beans', merged: false }));
    const [item] = await repo.items.listActive();
    expect(item).toMatchObject({
      name: 'Baked Beans',
      product_id: BEANS,
      source: 'barcode',
      location: 'pantry',
      quantity: 415,
      unit: 'g',
      expiry_kind: 'estimated',
      expiry_date: estimate,
    });
    expect(await repo.overrides.get(BEANS)).toBeUndefined();
  });

  it('turns an edited estimate into the date on the pack', async () => {
    open(BEANS, beansRemote());
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    fireEvent.change(await within(sheet).findByLabelText('Estimated date'), {
      target: { value: '2027-06-30' },
    });
    expect(within(sheet).getByLabelText('Best before date')).toHaveValue('2027-06-30');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Use by' }));
    expect(within(sheet).getByLabelText('Use by date')).toHaveValue('2027-06-30');
    add();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const [item] = await repo.items.listActive();
    expect(item).toMatchObject({ expiry_kind: 'use_by', expiry_date: '2027-06-30' });
  });

  it('can go back to the estimate, or have no date', async () => {
    open(BEANS, beansRemote());
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'No date' }));
    expect(within(sheet).queryByLabelText('Estimated date')).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: /^Use estimate/ }));
    expect(within(sheet).getByLabelText('Estimated date')).toBeVisible();
  });

  it('asks what an unknown barcode is right there, estimates from the name and remembers it (Req 9.3)', async () => {
    open(MYSTERY, fakeRemote({}));
    const sheet = await screen.findByRole('dialog', { name: 'Barcode 96385074' });
    expect(await within(sheet).findByText(/We don’t know this barcode/)).toBeVisible();

    add();
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('Say what it is');
    expect(saved).not.toHaveBeenCalled();

    fireEvent.change(within(sheet).getByLabelText('What is it?'), {
      target: { value: 'Oat milk' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fridge' }));
    expect(within(sheet).getByLabelText('Estimated date')).toHaveValue(addDays(today, 7));
    add();
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ name: 'Oat milk', merged: false }));
    expect(await repo.overrides.get(MYSTERY)).toMatchObject({
      name: 'Oat milk',
      category: 'milk',
      default_location: 'fridge',
    });
  });

  it('adds to the item at home when the dates belong together (Req 9.4)', async () => {
    await repo.items.create({
      name: 'Baked Beans',
      location: 'pantry',
      product_id: BEANS,
      quantity: 415,
      unit: 'g',
      expiry_kind: 'estimated',
      expiry_date: addDays(today, 700),
    });
    open(BEANS, beansRemote());
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    const home = await within(sheet).findByRole('group', { name: 'Already at home' });
    expect(home).toHaveTextContent('You already have these beans, 415 g');
    expect(within(home).getByRole('button', { name: /Add to it/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(home).toHaveTextContent('Becomes 830 g');

    fireEvent.click(screen.getByRole('button', { name: 'Add to it and scan next' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ name: 'Baked Beans', merged: true }));
    const items = await repo.items.listActive();
    expect(items).toHaveLength(1);
    // The earlier date stays, so the reminder still comes in time.
    expect(items[0]).toMatchObject({ quantity: 830, expiry_date: addDays(today, 700) });
  });

  it('keeps a separate batch when the pack dates differ (Req 9.4)', async () => {
    await repo.items.create({
      name: 'Baked Beans',
      location: 'pantry',
      product_id: BEANS,
      quantity: 415,
      unit: 'g',
      expiry_kind: 'best_before',
      expiry_date: '2027-03-01',
    });
    open(BEANS, beansRemote());
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    const home = await within(sheet).findByRole('group', { name: 'Already at home' });
    expect(home).toHaveTextContent('best before 1 Mar');
    expect(within(home).getByRole('button', { name: /Keep separate/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(home).toHaveTextContent('The dates differ');

    // The same pack date as the one at home: back to adding to it.
    fireEvent.change(within(sheet).getByLabelText('Estimated date'), {
      target: { value: '2027-03-01' },
    });
    expect(within(home).getByRole('button', { name: /Add to it/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.change(within(sheet).getByLabelText('Best before date'), {
      target: { value: '2027-05-01' },
    });
    add();
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ name: 'Baked Beans', merged: false }));
    const dates = (await repo.items.listActive()).map((i) => i.expiry_date).sort();
    expect(dates).toEqual(['2027-03-01', '2027-05-01']);
  });

  it('explains a lookup that needs sign-in and still lets the user name it', async () => {
    open(MYSTERY, fakeRemote({ [MYSTERY]: { status: 'signed_out' } }));
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText(/Sign in \(Settings › Account\)/)).toBeVisible();
    expect(within(sheet).getByLabelText('What is it?')).toBeVisible();
  });

  it('adds a code scanned offline under a stand-in name (Req 9.5)', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    open(MYSTERY, fakeRemote({}));
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText(/You’re offline/)).toBeVisible();
    add();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const [item] = await repo.items.listActive();
    expect(item?.name).toBe('Barcode 96385074');
    expect(await repo.overrides.get(MYSTERY)).toBeUndefined();
  });

  it('skips the scan without adding anything', async () => {
    open(BEANS, beansRemote());
    fireEvent.click(await screen.findByRole('button', { name: 'Skip this scan' }));
    expect(skipped).toHaveBeenCalled();
    expect(await repo.items.listActive()).toEqual([]);
  });

  it('reads the date and an unknown label from photos (Req 9.2, 9.3)', async () => {
    const extract = {
      extract: vi.fn(async (mode: string) =>
        mode === 'date'
          ? {
              status: 'ok',
              date: {
                expiry_date: '2028-03-31',
                expiry_kind: 'best_before',
                expiry_text: 'BBE MAR 2028',
                confidence: 0.92,
              },
            }
          : {
              status: 'ok',
              items: [
                {
                  name: 'Oat drink',
                  category: 'milk',
                  quantity: 1,
                  unit: 'L',
                  expiry_date: null,
                  expiry_kind: 'none',
                  suggested_location: 'fridge',
                  confidence: { name: 0.9, expiry: 0 },
                },
              ],
            },
      ),
    } as unknown as ExtractRemote;
    open(MYSTERY, fakeRemote({}), extract);
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByText(/We don’t know this barcode/);
    snap(sheet, 'Photo of label');
    expect(await within(sheet).findByText('Filled in from the label.')).toBeVisible();
    expect(within(sheet).getByLabelText('What is it?')).toHaveValue('Oat drink');
    expect(within(sheet).getByLabelText('Estimated date')).toHaveValue(addDays(today, 7));

    snap(sheet, 'Photo of the date');
    expect(await within(sheet).findByText('Read “BBE MAR 2028”.')).toBeVisible();
    expect(within(sheet).getByLabelText('Best before date')).toHaveValue('2028-03-31');
  });

  it('reads the date on the phone first, and asks Claude only for "Try harder"', async () => {
    vi.mocked(readTextOnDevice).mockResolvedValueOnce('BEST BEFORE 14 MAR 2030');
    const extract = {
      extract: vi.fn(async () => ({
        status: 'ok',
        date: {
          expiry_date: '2030-03-15',
          expiry_kind: 'use_by',
          expiry_text: 'USE BY 15 MAR 2030',
          confidence: 0.92,
        },
      })),
    } as unknown as ExtractRemote;
    open(BEANS, beansRemote(), extract);
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    snap(sheet, 'Photo of the date');
    expect(
      await within(sheet).findByText(
        'Read “BEST BEFORE 14 MAR 2030” on this device. Please check it.',
      ),
    ).toBeVisible();
    expect(within(sheet).getByLabelText('Best before date')).toHaveValue('2030-03-14');
    expect(extract.extract).not.toHaveBeenCalled();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Try harder with AI' }));
    expect(await within(sheet).findByText('Read “USE BY 15 MAR 2030”.')).toBeVisible();
    expect(within(sheet).getByLabelText('Use by date')).toHaveValue('2030-03-15');
    expect(extract.extract).toHaveBeenCalledTimes(1);
    expect(within(sheet).queryByRole('button', { name: 'Try harder with AI' })).toBeNull();
  });

  it('reads dates on the phone with no photo backend at all', async () => {
    vi.mocked(readTextOnDevice).mockResolvedValueOnce('USE BY 20/12/30');
    open(BEANS, beansRemote(), null);
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    snap(sheet, 'Photo of the date');
    expect(await within(sheet).findByText(/on this device/)).toBeVisible();
    expect(within(sheet).getByLabelText('Use by date')).toHaveValue('2030-12-20');
    expect(within(sheet).queryByRole('button', { name: 'Try harder with AI' })).toBeNull();
  });
});
