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

describe('Review scanned items', () => {
  it('pre-fills a found product and adds it as a barcode item (Req 9.1, 9.2)', async () => {
    batchTray.add(BEANS, 'typed');
    batchTray.add(BEANS, 'typed');
    openReview(fakeRemote({ [BEANS]: { status: 'found', product: BEANS_PRODUCT } }));

    const beans = await card(BEANS);
    await within(beans).findByText(/Found on Open Food Facts · Heinz · 415 g/);
    expect(within(beans).getByLabelText('Name')).toHaveValue('Baked Beans');
    expect(within(beans).getByLabelText('Location')).toHaveValue('pantry');
    expect(within(beans).getByLabelText('Quantity')).toHaveValue(830);
    expect(within(beans).getByLabelText('Unit')).toHaveValue('g');

    fireEvent.click(within(beans).getByRole('button', { name: /^Estimate/ }));
    expect(within(beans).getByLabelText('Date type')).toHaveValue('estimated');
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 items' }));

    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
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
    expect(await screen.findByRole('tab', { name: 'Pantry' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('asks for a name when a code is not found and remembers it (Req 9.3)', async () => {
    batchTray.add(MYSTERY, 'typed');
    openReview(fakeRemote({}));

    const mystery = await card(MYSTERY);
    await within(mystery).findByText(/Not in Open Food Facts/);
    expect(within(mystery).queryByRole('button', { name: 'Photo of front label' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    expect(await within(mystery).findByText('Give it a name.')).toBeInTheDocument();

    fireEvent.change(within(mystery).getByLabelText('Name'), {
      target: { value: 'Farm shop eggs' },
    });
    fireEvent.change(within(mystery).getByLabelText('Location'), { target: { value: 'fridge' } });
    fireEvent.change(within(mystery).getByLabelText('Type'), { target: { value: 'eggs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));

    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
    expect(await repo.overrides.get(MYSTERY)).toMatchObject({
      name: 'Farm shop eggs',
      category: 'eggs',
      default_location: 'fridge',
    });
  });

  it('offers +1 quantity or a new entry for an item already in stock (Req 9.4)', async () => {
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
    const plusOne = await within(beans).findByRole('radio', { name: /\+1 quantity/ });
    expect(plusOne).toBeChecked();
    expect(within(beans).getByText('(now 830 g)')).toBeInTheDocument();
    expect(within(beans).queryByLabelText('Name')).not.toBeInTheDocument();
    // The local cache answered, so the server was never asked.
    expect(remote.lookup).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
    expect(await repo.items.listActive()).toHaveLength(1);
    expect((await repo.items.get(existing.id))?.quantity).toBe(830);
  });

  it('adds a separate entry with its own date when asked (Req 9.4)', async () => {
    await repo.products.cache(BEANS_PRODUCT);
    await repo.items.create({ name: 'Baked Beans', location: 'pantry', product_id: BEANS });
    batchTray.add(BEANS, 'typed');
    openReview(null);

    const beans = await card(BEANS);
    fireEvent.click(
      await within(beans).findByRole('radio', { name: 'New entry with its own date' }),
    );
    fireEvent.change(within(beans).getByLabelText('Expiry date'), {
      target: { value: '2027-06-30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));

    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
    const items = await repo.items.listActive();
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ expiry_date: '2027-06-30', expiry_kind: 'best_before' });
  });

  it('explains when a lookup is impossible and still allows manual entry', async () => {
    batchTray.add(MYSTERY, 'typed');
    openReview(fakeRemote({ [MYSTERY]: { status: 'signed_out' } }));
    const mystery = await card(MYSTERY);
    expect(await within(mystery).findByText(/Sign in .* to look up new barcodes/)).toBeVisible();
    expect(within(mystery).getByLabelText('Name')).toHaveValue('');
  });

  it('removes a code from the batch', async () => {
    batchTray.add(BEANS, 'typed');
    batchTray.add(MYSTERY, 'typed');
    openReview(null);
    const mystery = await card(MYSTERY);
    fireEvent.click(within(mystery).getByRole('button', { name: `Remove ${MYSTERY}` }));
    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: `Barcode ${MYSTERY}` })).toBeNull(),
    );
    expect(batchTray.get().map((e) => e.code)).toEqual([BEANS]);
  });

  it('opens from the scanner’s Review button', async () => {
    batchTray.add(BEANS, 'typed');
    window.history.replaceState(null, '', '/scan');
    render(<App repository={repo} auth={null} sync={null} barcode={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review 1 item' }));
    expect(await screen.findByRole('heading', { name: 'Review scanned items' })).toBeVisible();
    expect(window.location.pathname).toBe('/scan/review');
  });
});
