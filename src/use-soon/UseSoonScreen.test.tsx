import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import { addDays, formatShortDate, toLocalIsoDate } from '../domain';
import { testRepository } from '../test/repository.ts';
import { openAddItem } from '../test/addItem.ts';

let repo: Repository;
const today = toLocalIsoDate();
const short = (offset: number) => formatShortDate(addDays(today, offset), { reference: today });

beforeEach(() => {
  repo = testRepository();
});

function openUseSoon() {
  window.history.replaceState(null, '', '/use-soon');
  return render(<App repository={repo} />);
}

const rowNames = async () => {
  const list = await screen.findByRole('list', { name: 'Use soon items' });
  return within(list)
    .getAllByRole('listitem')
    .map((li) => li.querySelector('.item-name')!.textContent);
};

describe('Use soon view', () => {
  it('opens straight from /use-soon, as a notification would (Req 5.3)', async () => {
    openUseSoon();
    expect(screen.getByRole('heading', { name: 'Use soon' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(await screen.findByText('Nothing to use up right now.')).toBeInTheDocument();
  });

  it('lists expiring and expired items from every location, soonest first (Req 3.2)', async () => {
    await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      expiry_date: addDays(today, 2),
      expiry_kind: 'use_by',
    });
    await repo.items.create({
      name: 'Crackers',
      location: 'pantry',
      expiry_date: addDays(today, -3),
      expiry_kind: 'best_before',
    });
    await repo.items.create({
      name: 'Peas',
      location: 'freezer',
      expiry_date: today,
      expiry_kind: 'best_before',
    });
    // Not shown: fresh, no date, and no expiry at all.
    await repo.items.create({
      name: 'Rice',
      location: 'pantry',
      expiry_date: addDays(today, 30),
      expiry_kind: 'best_before',
    });
    await repo.items.create({ name: 'Bread', location: 'pantry' });
    await repo.items.create({ name: 'Cumin', location: 'spice_rack', expiry_kind: 'none' });

    openUseSoon();

    expect(await rowNames()).toEqual(['Crackers', 'Peas', 'Milk']);
    const crackers = screen.getByText('Crackers').closest('li')!;
    expect(crackers).toHaveTextContent('Past best before');
    expect(crackers).toHaveTextContent('Pantry');
    expect(screen.getByText('Peas').closest('li')).toHaveTextContent('Freezer');
    expect(screen.getByText('Milk').closest('li')).toHaveTextContent(`Use by ${short(2)}Fridge`);
  });

  it('uses the expiring-soon setting', async () => {
    await repo.settings.update({ expiring_soon_days: 7 });
    await repo.items.create({
      name: 'Cheese',
      location: 'fridge',
      expiry_date: addDays(today, 6),
      expiry_kind: 'use_by',
    });
    openUseSoon();
    expect(await rowNames()).toEqual(['Cheese']);
  });

  it('labels estimated dates with "~" (Req 4.2)', async () => {
    await repo.items.create({
      name: 'Leftover curry',
      location: 'fridge',
      expiry_date: addDays(today, 1),
      expiry_kind: 'estimated',
    });
    openUseSoon();
    const row = (await screen.findByText('Leftover curry')).closest('li')!;
    expect(row).toHaveTextContent(`Good until ~ ${short(1)}`);
  });

  it('lets the user override an estimate, and the item leaves once it is no longer due (Req 4.3)', async () => {
    await repo.items.create({
      name: 'Coriander',
      location: 'fridge',
      expiry_date: addDays(today, 1),
      expiry_kind: 'estimated',
    });
    openUseSoon();
    fireEvent.click(await screen.findByRole('button', { name: /^Coriander/ }));

    const dialog = screen.getByRole('dialog', { name: 'Edit Coriander' });
    fireEvent.change(within(dialog).getByLabelText('Expiry date'), {
      target: { value: addDays(today, 10) },
    });
    fireEvent.change(within(dialog).getByLabelText('Date type'), { target: { value: 'use_by' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Nothing to use up right now.')).toBeInTheDocument();
    const [saved] = await repo.items.listActive();
    expect(saved).toMatchObject({ expiry_kind: 'use_by', expiry_date: addDays(today, 10) });
  });

  it('marks an item used from the list', async () => {
    await repo.items.create({
      name: 'Yoghurt',
      location: 'fridge',
      expiry_date: today,
      expiry_kind: 'use_by',
    });
    openUseSoon();
    fireEvent.click(await screen.findByRole('button', { name: /^Yoghurt/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Used' }));

    expect(await screen.findByText('Yoghurt marked as used up')).toBeInTheDocument();
    await waitFor(async () => expect(await repo.items.listActive()).toHaveLength(0));
    expect(screen.getByText('Nothing to use up right now.')).toBeInTheDocument();
  });

  it('switches between the inventory and Home, and Back returns', async () => {
    render(<App repository={repo} />);
    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    expect(window.location.pathname).toBe('/');
    expect(await screen.findByRole('heading', { name: 'Use soon' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Inventory' }));
    expect(window.location.pathname).toBe('/inventory');
    expect(screen.getByRole('tab', { name: 'Fridge' })).toBeInTheDocument();

    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await screen.findByRole('heading', { name: 'Use soon' })).toBeInTheDocument();
  });

  it("adds from the bar's + on Home too, starting on the fridge", async () => {
    openUseSoon();
    await screen.findByText('Nothing to use up right now.');
    const dialog = await openAddItem();
    expect(within(dialog).getByLabelText('Location')).toHaveValue('fridge');
  });
});
