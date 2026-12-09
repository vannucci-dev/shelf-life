import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import { addDays, toLocalIsoDate } from '../domain';
import { testRepository } from '../test/repository.ts';
import { openAddItem } from '../test/addItem.ts';

let repo: Repository;
const today = toLocalIsoDate();

beforeEach(() => {
  repo = testRepository();
  window.history.replaceState(null, '', '/inventory');
});

function renderApp() {
  return render(<App repository={repo} />);
}

const list = (name: string) => screen.findByRole('list', { name: `${name} items` });
const row = async (name: string) =>
  (await screen.findByText(name, { selector: '.row-title' })).closest('li')!;
const titles = (el: HTMLElement) =>
  within(el)
    .getAllByRole('listitem')
    .map((r) => r.querySelector('.row-title')!.textContent);
const openItem = async (name: string) => {
  fireEvent.click(within(await row(name)).getByRole('button'));
  return screen.findByRole('dialog', { name });
};

describe('Inventory', () => {
  it('shows the empty state with scan and add buttons (InventoryEmpty board)', async () => {
    renderApp();
    const empty = await screen.findByRole('region', { name: 'Nothing here yet' });
    expect(within(empty).getByRole('button', { name: 'Scan your first item' })).toBeVisible();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    fireEvent.click(within(empty).getByRole('button', { name: 'Add it yourself' }));
    expect(await screen.findByRole('heading', { name: 'Add it yourself' })).toBeInTheDocument();
  });

  it('adds an item to the open location and shows it at once (Req 1.1, 1.2)', async () => {
    await repo.items.create({ name: 'Salt', location: 'spice_rack' });
    renderApp();
    fireEvent.click(await screen.findByRole('tab', { name: 'Pantry' }));
    const form = await openAddItem();

    expect(within(form).getByRole('button', { name: 'Pantry' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: ' Rice ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'More quantity' }));
    fireEvent.change(within(form).getByLabelText('Unit'), { target: { value: 'kg' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add to Pantry' }));

    // Back on Inventory, where it started.
    expect(await row('Rice')).toHaveTextContent('2 kg');
    expect(window.location.pathname).toBe('/inventory');
    expect(screen.getByText('Rice added to the pantry')).toBeVisible();
    const [saved] = await repo.items.listActive('pantry');
    expect(saved).toMatchObject({ name: 'Rice', quantity: 2, unit: 'kg', expiry_kind: 'none' });
  });

  it('requires a name', async () => {
    renderApp();
    await openAddItem();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give it a name.');
    expect(await repo.items.listActive()).toHaveLength(0);
  });

  it('groups All by location with counts, soonest first, undated last (Req 6.2)', async () => {
    await repo.items.create({ name: 'Paprika', location: 'fridge' });
    await repo.items.create({
      name: 'Yoghurt',
      location: 'fridge',
      expiry_date: addDays(today, -1),
      expiry_kind: 'best_before',
    });
    await repo.items.create({
      name: 'Chicken',
      location: 'fridge',
      expiry_date: addDays(today, -1),
      expiry_kind: 'use_by',
    });
    await repo.items.create({
      name: 'Soup',
      location: 'fridge',
      expiry_date: addDays(today, 2),
      expiry_kind: 'estimated',
    });
    await repo.items.create({
      name: 'Rice',
      location: 'pantry',
      expiry_date: addDays(today, 30),
      expiry_kind: 'best_before',
    });
    renderApp();

    const fridge = await list('Fridge');
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
    expect(titles(fridge)).toEqual(['Chicken', 'Yoghurt', 'Soup', 'Paprika']);
    expect(screen.getByRole('region', { name: 'Fridge' })).toHaveTextContent('4 items');
    expect(screen.getByRole('region', { name: 'Pantry' })).toHaveTextContent('1 item');
    expect(screen.queryByRole('region', { name: 'Freezer' })).not.toBeInTheDocument();

    const rows = within(fridge).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Expired');
    expect(rows[1]).toHaveTextContent('Past best before');
    expect(rows[2]).toHaveTextContent('2 days');
    expect(rows[3]).not.toHaveTextContent(/day|Expired|Past/);
    expect(within(await list('Pantry')).getByRole('listitem')).toHaveTextContent('30 days');
  });

  it('shows one location from the control, with a 5-cell layout and no sort button', async () => {
    await repo.items.create({ name: 'Peas', location: 'freezer' });
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    renderApp();
    const tabs = within(await screen.findByRole('tablist', { name: 'Locations' })).getAllByRole(
      'tab',
    );
    expect(tabs.map((t) => t.textContent)).toEqual([
      'All',
      'Fridge',
      'Freezer',
      'Pantry',
      'Spices',
    ]);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Freezer' }));
    expect(titles(await list('Freezer'))).toEqual(['Peas']);
    expect(screen.queryByRole('list', { name: 'Fridge items' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Pantry' }));
    expect(await screen.findByText('Nothing in the pantry yet.')).toBeInTheDocument();
  });

  it('searches names across locations, partial and any case (Req 6.1, 6.3)', async () => {
    await repo.items.create({ name: 'Semi-skimmed milk', location: 'fridge', quantity: 1 });
    await repo.items.create({ name: 'Milk', location: 'freezer', quantity: 2 });
    await repo.items.create({ name: 'Bread', location: 'pantry' });
    renderApp();

    const search = await screen.findByRole('searchbox', { name: 'Search items' });
    expect(search).toHaveAttribute('placeholder', 'Search 3 items');
    fireEvent.change(search, { target: { value: 'MIL' } });

    expect(titles(await list('Fridge'))).toEqual(['Semi-skimmed milk']);
    expect(titles(await list('Freezer'))).toEqual(['Milk']);
    expect(await row('Milk')).toHaveTextContent('2');
    expect(screen.queryByRole('list', { name: 'Pantry items' })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'tomato' } });
    expect(await screen.findByText('No items match “tomato”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveValue('');
    expect(await list('Pantry')).toBeInTheDocument();
  });

  it('serves old /search links on Inventory', async () => {
    window.history.replaceState(null, '', '/search');
    renderApp();
    expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeInTheDocument();
  });
});

describe('Item detail', () => {
  it('shows the expiry card, fields and who added it (ItemDetail board)', async () => {
    await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      quantity: 1,
      unit: 'L',
      expiry_date: addDays(today, 1),
      expiry_kind: 'use_by',
    });
    renderApp();
    const sheet = await openItem('Milk');

    expect(within(sheet).getByRole('region', { name: 'Expiry' })).toHaveTextContent(
      /Use by tomorrow, /,
    );
    expect(sheet).toHaveTextContent('1 L');
    expect(sheet).toHaveTextContent(/Where\s*Fridge/);
    expect(within(sheet).getByRole('switch', { name: 'Opened' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(sheet).toHaveTextContent(/on the pack/);
    expect(sheet).toHaveTextContent(/Added, today at \d+:\d\d · typed in/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('marks an item opened and back (Req 1.3)', async () => {
    const jam = await repo.items.create({ name: 'Jam', location: 'fridge' });
    renderApp();
    const sheet = await openItem('Jam');
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Opened' }));
    await waitFor(() =>
      expect(within(sheet).getByRole('switch', { name: 'Opened' })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    );
    expect((await repo.items.get(jam.id))?.opened_at).toBe(today);
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Opened' }));
    await waitFor(async () => expect((await repo.items.get(jam.id))?.opened_at).toBeUndefined());
  });

  it('edits an item and updates its expiry status (Req 1.3, 4.3)', async () => {
    await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      expiry_date: addDays(today, 10),
    });
    renderApp();
    const sheet = await openItem('Milk');
    fireEvent.click(within(sheet).getByRole('button', { name: /Best before/ }));

    const dialog = screen.getByRole('dialog', { name: 'Edit Milk' });
    fireEvent.change(within(dialog).getByLabelText('Expiry date'), {
      target: { value: addDays(today, 1) },
    });
    fireEvent.change(within(dialog).getByLabelText('Date type'), { target: { value: 'use_by' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    // Back on the detail, with the new date.
    const back = await screen.findByRole('dialog', { name: 'Milk' });
    expect(within(back).getByRole('region', { name: 'Expiry' })).toHaveTextContent(
      'Use by tomorrow',
    );
    fireEvent.click(within(back).getByRole('button', { name: 'Close' }));
    await waitFor(async () => expect(await row('Milk')).toHaveTextContent('1 day'));
    expect((await repo.items.listActive())[0]).toMatchObject({
      expiry_kind: 'use_by',
      expiry_date: addDays(today, 1),
    });
  });

  it('moves an item to another location without re-entering it (Req 1.6)', async () => {
    const milk = await repo.items.create({ name: 'Milk', location: 'fridge', quantity: 1 });
    renderApp();
    const sheet = await openItem('Milk');
    fireEvent.click(within(sheet).getByRole('button', { name: /Where/ }));
    const picker = screen.getByRole('dialog', { name: 'Move Milk' });
    fireEvent.click(within(picker).getByRole('button', { name: 'Freezer' }));

    expect(await screen.findByText('Milk moved to the freezer')).toHaveRole('status');
    const back = await screen.findByRole('dialog', { name: 'Milk' });
    await waitFor(() => expect(back).toHaveTextContent(/Where\s*Freezer/));
    expect(await repo.items.get(milk.id)).toMatchObject({ location: 'freezer', quantity: 1 });
  });

  it('steps the quantity and asks "finished?" at zero (Req 1.5, ItemUsedUp board)', async () => {
    const eggs = await repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 1 });
    renderApp();
    const sheet = await openItem('Eggs');

    fireEvent.click(within(sheet).getByRole('button', { name: 'One more Eggs' }));
    await waitFor(() => expect(within(sheet).getByRole('status')).toHaveTextContent('2'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'One less Eggs' }));
    await waitFor(() => expect(within(sheet).getByRole('status')).toHaveTextContent('1'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'One less Eggs' }));

    const prompt = await screen.findByRole('alertdialog', { name: 'Eggs is finished?' });
    expect((await repo.items.get(eggs.id))?.quantity).toBe(0);

    fireEvent.click(within(prompt).getByRole('button', { name: 'Keep it at 0' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Eggs' })).toBeInTheDocument();
    expect((await repo.items.get(eggs.id))?.status).toBe('active');
  });

  it('records "used up" from the zero prompt (Req 1.4, 1.5)', async () => {
    const eggs = await repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 1 });
    await repo.items.create({ name: 'Ham', location: 'fridge' });
    renderApp();
    const sheet = await openItem('Eggs');
    fireEvent.click(within(sheet).getByRole('button', { name: 'One less Eggs' }));
    const prompt = await screen.findByRole('alertdialog');
    fireEvent.click(within(prompt).getByRole('button', { name: 'Used it up' }));

    expect(await screen.findByText('Eggs marked as used up')).toHaveRole('status');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await repo.items.get(eggs.id)).toMatchObject({ status: 'consumed' });
  });

  it('records "thrown away" from the item sheet (Req 1.4)', async () => {
    const ham = await repo.items.create({ name: 'Ham', location: 'fridge' });
    await repo.items.create({ name: 'Eggs', location: 'fridge' });
    renderApp();
    const sheet = await openItem('Ham');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Thrown away' }));

    expect(await screen.findByText('Ham marked as thrown away')).toHaveRole('status');
    expect(await repo.items.get(ham.id)).toMatchObject({ status: 'discarded' });
    await waitFor(() =>
      expect(screen.queryByText('Ham', { selector: '.row-title' })).not.toBeInTheDocument(),
    );
  });

  it('closes a sheet with Escape', async () => {
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Add food' }));
    expect(screen.getByRole('dialog', { name: 'Add food' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
