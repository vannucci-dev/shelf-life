import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { NewItem, Repository } from '../db';
import { addDays, toLocalIsoDate } from '../domain';
import { testRepository } from '../test/repository.ts';

let repo: Repository;
const today = toLocalIsoDate();

beforeEach(() => {
  repo = testRepository();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function openHome(path = '/') {
  window.history.replaceState(null, '', path);
  return render(<App repository={repo} />);
}

const add = (name: string, offset: number | null, extra: Partial<NewItem> = {}) =>
  repo.items.create({
    name,
    location: 'fridge',
    ...(offset === null ? {} : { expiry_date: addDays(today, offset), expiry_kind: 'use_by' }),
    ...extra,
  });

const section = (name: string) => screen.findByRole('region', { name });
const names = (list: HTMLElement) =>
  within(list)
    .getAllByRole('listitem')
    .map((li) => li.querySelector('.hero-row-title')!.textContent);

describe('Home', () => {
  it('opens from /use-soon too, as a notification would (Req 5.3)', async () => {
    await add('Milk', 1);
    openHome('/use-soon');
    expect(screen.getByRole('heading', { level: 1, name: 'Shelf Life' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(await section('Use within 3 days')).toHaveTextContent('Milk');
  });

  it('shows due items in the green card and expired ones in the red card (Req 3.2)', async () => {
    await add('Peas', 3, { location: 'freezer', expiry_kind: 'best_before' });
    await add('Milk', 1);
    await add('Chicken thighs', -2);
    await add('Crackers', -3, { location: 'pantry', expiry_kind: 'best_before' });
    await add('Oats', -8, { location: 'pantry', expiry_kind: 'best_before' });
    await add('Rice', 40, { location: 'pantry', expiry_kind: 'best_before' });
    await add('Cumin', null, { location: 'spice_rack', expiry_kind: 'none' });
    openHome();

    const hero = await section('Use within 3 days');
    expect(names(within(hero).getByRole('list'))).toEqual(['Crackers', 'Milk', 'Peas']);
    expect(hero).toHaveTextContent('3 items');
    expect(within(hero).getByText('Peas').closest('li')).toHaveTextContent(
      /Best before .* · Freezer/,
    );
    // A best-before in its 7-day grace is amber and still worth cooking.
    expect(within(hero).getByText('Crackers').closest('li')).toHaveTextContent('Past');
    expect(within(hero).getByRole('link', { name: 'Find recipes for these 3' })).toHaveAttribute(
      'href',
      '/recipes',
    );

    const expired = await section('Expired');
    expect(names(within(expired).getByRole('list'))).toEqual(['Oats', 'Chicken thighs']);
    expect(within(expired).getAllByRole('button', { name: /^Remove/ })).toHaveLength(2);
    // Never offers to cook expired food.
    expect(within(expired).queryByRole('link')).not.toBeInTheDocument();
  });

  it('hides the Expired card when nothing has expired', async () => {
    await add('Milk', 1);
    openHome();
    await section('Use within 3 days');
    expect(screen.queryByRole('region', { name: 'Expired' })).not.toBeInTheDocument();
  });

  it('removes an expired item as thrown away, with Undo', async () => {
    const hummus = await add('Hummus', -1);
    await add('Milk', 1);
    openHome();
    const expired = await section('Expired');
    fireEvent.click(within(expired).getByRole('button', { name: 'Remove Hummus' }));

    const toast = await screen.findByText('Hummus marked as thrown away');
    expect(toast).toHaveRole('status');
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Expired' })).not.toBeInTheDocument(),
    );
    expect(await repo.items.get(hummus.id)).toMatchObject({ status: 'discarded' });

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(await section('Expired')).toHaveTextContent('Hummus');
    expect(await repo.items.get(hummus.id)).toMatchObject({ status: 'active' });
  });

  it('opens the item detail sheet from a row', async () => {
    await add('Milk', 1);
    openHome();
    fireEvent.click(await screen.findByRole('button', { name: /^Milk/ }));
    expect(await screen.findByRole('dialog', { name: 'Milk' })).toBeInTheDocument();
  });

  it('uses the expiring-soon setting', async () => {
    await repo.settings.update({ expiring_soon_days: 7 });
    await add('Cheese', 6);
    openHome();
    expect(await section('Use within 7 days')).toHaveTextContent('Cheese');
    expect(screen.getByRole('link', { name: 'Find recipes for this' })).toBeInTheDocument();
  });

  it('opens Recipes from the hero card', async () => {
    await add('Milk', 1);
    openHome();
    fireEvent.click(await screen.findByRole('link', { name: 'Find recipes for this' }));
    expect(window.location.pathname).toBe('/recipes');
  });

  it('says recipes need a connection when offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await add('Milk', 1);
    openHome();
    const hero = await section('Use within 3 days');
    expect(within(hero).getByRole('button', { name: 'Recipes need a connection' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Offline');
  });

  it('shows the all-clear card with the next item when nothing is due', async () => {
    await add('Greek yoghurt', 6);
    await add('Rice', 90, { expiry_kind: 'best_before' });
    openHome();
    const clear = await section('Nothing to use up yet');
    expect(clear).toHaveTextContent('Nothing goes off in the next 3 days');
    expect(clear).toHaveTextContent('Next upGreek yoghurtin 6 days');
  });

  describe('first steps (Req 13.6)', () => {
    it('shows the empty kitchen, with scanning first and a way to join a household', async () => {
      openHome();
      expect(await section('Your kitchen is empty')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Scan your first item' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Got an invite\?/ })).toHaveAttribute(
        'href',
        '/join',
      );

      fireEvent.click(screen.getByRole('button', { name: 'Add it yourself' }));
      expect(window.location.pathname).toBe('/add');
      expect(await screen.findByRole('heading', { name: 'Add it yourself' })).toBeInTheDocument();
    });

    it('scans from the empty kitchen', async () => {
      openHome();
      fireEvent.click(await screen.findByRole('button', { name: 'Scan your first item' }));
      expect(window.location.pathname).toBe('/scan');
    });

    it('counts up to 5 items, then the card goes for good', async () => {
      await add('Greek yoghurt', 6);
      const { unmount } = openHome();
      const card = await section('1 of 5 items added');
      expect(within(card).getByRole('progressbar', { name: 'Items added' })).toHaveAttribute(
        'aria-valuenow',
        '1',
      );
      expect(within(card).getByRole('button', { name: 'Scan more items' })).toBeInTheDocument();

      await act(async () => {
        for (const name of ['Rice', 'Pasta', 'Beans', 'Oats']) await add(name, 30);
      });
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: /of 5 items added/ })).not.toBeInTheDocument(),
      );
      unmount();

      const [rice] = (await repo.items.listActive()).filter((i) => i.name === 'Rice');
      await repo.items.finish(rice!.id, 'consumed');
      openHome();
      await section('Nothing to use up yet');
      expect(screen.queryByRole('region', { name: /of 5 items added/ })).not.toBeInTheDocument();
    });
  });

  it('shows a loading skeleton before the inventory is read', () => {
    openHome();
    expect(screen.getByRole('region', { name: 'Loading your food' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });
});
