import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import { createLocalRepository, type Repository } from '../db';
import { addDays, toLocalIsoDate } from '../domain';

let repo: Repository;
const today = toLocalIsoDate();

beforeEach(() => {
  // Each write is a minute after the last, so "Recently added" has no ties.
  let t = Date.parse('2026-12-01T09:00:00Z');
  repo = createLocalRepository(`test-${crypto.randomUUID()}`, {
    now: () => new Date((t += 60_000)).toISOString(),
  });
});

function openSearch() {
  window.history.replaceState(null, '', '/search');
  return render(<App repository={repo} />);
}

const results = () => screen.findByRole('list', { name: 'Search results' });
const rowNames = async () =>
  [...(await results()).querySelectorAll('.item-name')].map((el) => el.textContent);
const search = (value: string) =>
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search items' }), {
    target: { value },
  });

async function seed() {
  await repo.items.create({
    name: 'Chopped tomatoes',
    location: 'pantry',
    expiry_date: addDays(today, 200),
  });
  await repo.items.create({
    name: 'Cherry tomatoes',
    location: 'fridge',
    expiry_date: addDays(today, 2),
  });
  await repo.items.create({
    name: 'Peas',
    location: 'freezer',
    expiry_date: addDays(today, -1),
    expiry_kind: 'use_by',
  });
  await repo.items.create({ name: 'Cumin', location: 'spice_rack', expiry_kind: 'none' });
}

describe('Search view', () => {
  it('opens from /search, with Inventory lit in the bar', async () => {
    openSearch();
    expect(screen.getByRole('heading', { name: 'Search' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Inventory' })).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByText('Nothing in your inventory yet.')).toBeInTheDocument();
  });

  it('opens from the search button on Inventory, and Close goes back (until task 27)', async () => {
    render(<App repository={repo} />);
    fireEvent.click(screen.getByRole('link', { name: 'Search' }));
    expect(window.location.pathname).toBe('/search');
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(window.location.pathname).toBe('/inventory');
  });

  it('matches partial, case-insensitive names across all locations (Req 6.1)', async () => {
    await seed();
    openSearch();
    expect(await rowNames()).toEqual(['Peas', 'Cherry tomatoes', 'Chopped tomatoes', 'Cumin']);

    search('TOM');
    await waitFor(async () =>
      expect(await rowNames()).toEqual(['Cherry tomatoes', 'Chopped tomatoes']),
    );
    expect(screen.getByRole('status')).toHaveTextContent('2 of 4 items');
    expect(screen.getByText('Chopped tomatoes').closest('li')).toHaveTextContent('Pantry');

    search('lentils');
    expect(await screen.findByText('No items match "lentils".')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    await waitFor(async () => expect(await rowNames()).toHaveLength(4));
  });

  it('filters by location and status, and sorts (Req 6.2)', async () => {
    await seed();
    openSearch();
    await results();

    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'fridge' } });
    await waitFor(async () => expect(await rowNames()).toEqual(['Cherry tomatoes']));

    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'expired' } });
    await waitFor(async () => expect(await rowNames()).toEqual(['Peas']));

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'none' } });
    await waitFor(async () => expect(await rowNames()).toEqual(['Cumin']));

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'name' } });
    await waitFor(async () =>
      expect(await rowNames()).toEqual(['Cherry tomatoes', 'Chopped tomatoes', 'Cumin', 'Peas']),
    );

    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'added' } });
    await waitFor(async () =>
      expect(await rowNames()).toEqual(['Cumin', 'Peas', 'Cherry tomatoes', 'Chopped tomatoes']),
    );
  });

  it('groups duplicate entries, each with its own quantity and date (Req 6.3)', async () => {
    await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      quantity: 1,
      unit: 'L',
      expiry_date: addDays(today, 1),
      expiry_kind: 'use_by',
    });
    await repo.items.create({
      name: 'milk',
      location: 'freezer',
      quantity: 2,
      unit: 'L',
      expiry_date: addDays(today, 40),
      expiry_kind: 'use_by',
    });
    await repo.items.create({ name: 'Bread', location: 'pantry' });
    openSearch();

    search('milk');
    const group = await screen.findByRole('list', { name: 'Milk · 2 entries' });
    const rows = within(group).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('1 L');
    expect(rows[0]).toHaveTextContent('Fridge');
    expect(rows[1]).toHaveTextContent('2 L');
    expect(rows[1]).toHaveTextContent('Freezer');
  });

  it('stays in sync with the database as items change', async () => {
    await seed();
    openSearch();
    search('tom');
    await waitFor(async () => expect(await rowNames()).toHaveLength(2));

    // Written elsewhere (another screen, tab or sync), not through this view.
    const [peas] = (await repo.items.listActive('freezer'))!;
    await repo.items.update(peas!.id, { name: 'Tomato soup' });
    await waitFor(async () => expect(await rowNames()).toContain('Tomato soup'));

    // An edit from the result list itself updates without a manual refresh.
    fireEvent.click(screen.getByText('Tomato soup'));
    fireEvent.click(screen.getByRole('button', { name: 'Used' }));
    await waitFor(async () => expect(await rowNames()).not.toContain('Tomato soup'));
  });
});
