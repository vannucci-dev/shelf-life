import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import type { Product } from '../domain';
import { batchTray } from '../scanner/batchTray';
import { testRepository } from '../test/repository.ts';
import type { BarcodeRemote, RemoteLookup } from './remote';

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

function fakeRemote(answers: Record<string, RemoteLookup>): BarcodeRemote {
  return {
    lookup: vi.fn(
      async (code: string): Promise<RemoteLookup> => answers[code] ?? { status: 'not_found' },
    ),
  };
}

function openReview(remote: BarcodeRemote | null) {
  window.history.replaceState(null, '', '/scan/review');
  render(<App repository={repo} auth={null} sync={null} barcode={remote} />);
}

const card = (code: string) => screen.findByRole('listitem', { name: `Barcode ${code}` });

beforeEach(() => {
  repo = testRepository();
  batchTray.clear();
});

describe('Check your items', () => {
  it('has no date caption, and fills in a found product (Req 9.1, 9.2)', async () => {
    batchTray.add(BEANS, 'typed');
    batchTray.add(BEANS, 'typed');
    openReview(fakeRemote({ [BEANS]: { status: 'found', product: BEANS_PRODUCT } }));

    expect(screen.getByRole('heading', { name: 'Check your items' })).toBeVisible();
    expect(document.querySelector('.screen-caption')).toBeNull();
    const beans = await card(BEANS);
    await within(beans).findByText('Baked Beans ×2');
    expect(beans).toHaveTextContent('415 g · Open Food Facts');
    expect(within(beans).getByLabelText('Location for Baked Beans')).toHaveValue('pantry');

    // The date sheet: an estimate from the kind of food.
    fireEvent.click(within(beans).getByRole('button', { name: /Date for Baked Beans/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    fireEvent.click(within(sheet).getByRole('button', { name: /^Estimate it/ }));
    expect(within(beans).getByRole('button', { name: /Good until ~/ })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 items' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await screen.findByText('2 items added')).toBeVisible();
    const [item] = await repo.items.listActive();
    expect(item).toMatchObject({
      name: 'Baked Beans',
      product_id: BEANS,
      source: 'barcode',
      location: 'pantry',
      quantity: 830,
      unit: 'g',
      expiry_kind: 'estimated',
    });
    expect(batchTray.get()).toEqual([]);
    expect(await repo.overrides.get(BEANS)).toBeUndefined();
  });

  it('sets a date from the pack in the date sheet', async () => {
    await repo.products.cache(BEANS_PRODUCT);
    batchTray.add(BEANS, 'typed');
    openReview(null);
    const beans = await card(BEANS);
    fireEvent.click(await within(beans).findByRole('button', { name: /Add date/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Baked Beans' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Use by' }));
    fireEvent.change(within(sheet).getByLabelText('Use by date'), {
      target: { value: '2027-06-30' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save date' }));
    expect(within(beans).getByRole('button', { name: /Use by Jun 2027/ })).toBeVisible();
  });

  it('asks what an unknown barcode is and remembers it (Req 9.3)', async () => {
    batchTray.add(MYSTERY, 'typed');
    openReview(fakeRemote({}));

    const mystery = await card(MYSTERY);
    await within(mystery).findByText('We don’t know this one');
    expect(mystery).toHaveTextContent('We’ll remember this barcode next time.');
    // No photo reading without a backend.
    expect(within(mystery).queryByRole('button', { name: 'Photo of label' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    expect(await within(mystery).findByText(/Say what it is/)).toBeInTheDocument();

    fireEvent.change(within(mystery).getByLabelText('What is it?'), {
      target: { value: 'Farm shop eggs' },
    });
    fireEvent.change(within(mystery).getByLabelText('Location for Farm shop eggs'), {
      target: { value: 'fridge' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await repo.overrides.get(MYSTERY)).toMatchObject({
      name: 'Farm shop eggs',
      default_location: 'fridge',
    });
  });

  it('asks about an item already at home, and adds to it (Req 9.4)', async () => {
    await repo.products.cache(BEANS_PRODUCT);
    const existing = await repo.items.create({
      name: 'Baked Beans',
      location: 'pantry',
      product_id: BEANS,
      quantity: 415,
      unit: 'g',
    });
    batchTray.add(BEANS, 'typed');
    const remote = fakeRemote({});
    openReview(remote);

    const beans = await card(BEANS);
    expect(await within(beans).findByText('Already in your Pantry')).toBeVisible();
    // The local cache answered, so the server was never asked.
    expect(remote.lookup).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    const sheet = await screen.findByRole('dialog', { name: 'You already have these beans' });
    expect(sheet).toHaveTextContent('Baked Beans, 415 g');
    expect(sheet).toHaveTextContent('Becomes 830 g');
    expect(sheet).not.toHaveTextContent(/added today/i);
    fireEvent.click(within(sheet).getByRole('button', { name: /Add to the one I have/ }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await repo.items.listActive()).toHaveLength(1);
    expect((await repo.items.get(existing.id))?.quantity).toBe(830);
  });

  it('keeps a duplicate separate with its own date (Req 9.4)', async () => {
    await repo.products.cache(BEANS_PRODUCT);
    await repo.items.create({ name: 'Baked Beans', location: 'pantry', product_id: BEANS });
    batchTray.add(BEANS, 'typed');
    openReview(null);

    const beans = await card(BEANS);
    fireEvent.click(await within(beans).findByRole('button', { name: /Add date/ }));
    const dates = await screen.findByRole('dialog', { name: 'Baked Beans' });
    fireEvent.change(within(dates).getByLabelText('Best before date'), {
      target: { value: '2027-06-30' },
    });
    fireEvent.click(within(dates).getByRole('button', { name: 'Save date' }));

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    const sheet = await screen.findByRole('dialog', { name: /You already have/ });
    expect(sheet).toHaveTextContent('The new one says best before 30 Jun 2027.');
    fireEvent.click(within(sheet).getByRole('button', { name: /Keep it separate/ }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    const items = await repo.items.listActive();
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ expiry_date: '2027-06-30', expiry_kind: 'best_before' });
  });

  it('removes the scan from the duplicate sheet', async () => {
    await repo.products.cache(BEANS_PRODUCT);
    await repo.items.create({ name: 'Baked Beans', location: 'pantry', product_id: BEANS });
    batchTray.add(BEANS, 'typed');
    openReview(null);
    const beans = await card(BEANS);
    fireEvent.click(await within(beans).findByRole('button', { name: 'Already in your Pantry' }));
    const sheet = await screen.findByRole('dialog', { name: /You already have/ });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove this scan' }));
    await waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());
    expect(batchTray.get()).toEqual([]);
  });

  it('explains a lookup that needs sign-in and still lets the user name it', async () => {
    batchTray.add(MYSTERY, 'typed');
    openReview(fakeRemote({ [MYSTERY]: { status: 'signed_out' } }));
    const mystery = await card(MYSTERY);
    expect(await within(mystery).findByText(/Sign in .* to look up new barcodes/)).toBeVisible();
    expect(within(mystery).getByLabelText('What is it?')).toHaveValue('');
  });

  it('removes a code from the batch', async () => {
    batchTray.add(BEANS, 'typed');
    batchTray.add(MYSTERY, 'typed');
    openReview(null);
    const mystery = await card(MYSTERY);
    fireEvent.click(
      await within(mystery).findByRole('button', { name: `Remove barcode ${MYSTERY} from batch` }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: `Barcode ${MYSTERY}` })).toBeNull(),
    );
    expect(batchTray.get().map((e) => e.code)).toEqual([BEANS]);
  });

  it('asks before discarding the batch on Close (Req 13.7)', async () => {
    batchTray.add(BEANS, 'typed');
    batchTray.add(MYSTERY, 'typed');
    batchTray.add(MYSTERY, 'typed');
    openReview(null);
    await card(MYSTERY);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Discard 3 scanned items?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep checking' }));
    expect(batchTray.get()).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard and close',
      }),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(batchTray.get()).toEqual([]);
  });

  it('adds codes scanned offline under a stand-in, and looks them up back online (Req 9.5)', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await repo.products.cache(BEANS_PRODUCT);
    batchTray.add(BEANS, 'typed');
    batchTray.add(MYSTERY, 'typed');
    const remote = fakeRemote({
      [MYSTERY]: {
        status: 'found',
        product: { ...BEANS_PRODUCT, barcode: MYSTERY, name: 'Oat drink', category: 'milk' },
      },
    });
    openReview(remote);

    expect(await screen.findByText('You’re offline')).toBeVisible();
    const beans = await card(BEANS);
    await within(beans).findByText('415 g · scanned before');
    const mystery = await card(MYSTERY);
    await within(mystery).findByText('Name comes when online');
    expect(within(mystery).getByText('Waiting')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 items' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect((await repo.items.listActive()).map((i) => i.name).sort()).toEqual([
      'Baked Beans',
      'Barcode 96385074',
    ]);
    expect(remote.lookup).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    await waitFor(async () =>
      expect((await repo.items.listActive()).map((i) => i.name).sort()).toEqual([
        'Baked Beans',
        'Oat drink',
      ]),
    );
    onLine.mockRestore();
  });

  it('opens from the scanner’s Done button', async () => {
    batchTray.add(BEANS, 'typed');
    window.history.replaceState(null, '', '/scan');
    render(<App repository={repo} auth={null} sync={null} barcode={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Done · check 1 item' }));
    expect(await screen.findByRole('heading', { name: 'Check your items' })).toBeVisible();
    expect(window.location.pathname).toBe('/scan/review');
  });
});
