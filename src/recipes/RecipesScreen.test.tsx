import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import { addDays, toLocalIsoDate } from '../domain';
import { testRepository } from '../test/repository.ts';
import type { RecipesRemote, RecipesResult, SuggestedRecipe } from './remote';

let repo: Repository;
const today = toLocalIsoDate();

const pie: SuggestedRecipe = {
  id: 'bbcgoodfood.com/recipes/spinach-feta-pie',
  title: 'Spinach and feta pie',
  source_url: 'https://www.bbcgoodfood.com/recipes/spinach-feta-pie',
  source_name: 'BBC Good Food',
  summary: 'Uses the spinach before it wilts.',
  minutes: 60,
  servings: 4,
  tags: ['vegetarian'],
  ingredients: [
    { name: 'spinach', quantity: '200 g', item_id: 'x', status: 'have', expiring: true },
    {
      name: 'filo pastry',
      quantity: '6 sheets',
      item_id: null,
      status: 'missing',
      expiring: false,
    },
    { name: 'olive oil', quantity: null, item_id: null, status: 'staple', expiring: false },
  ],
  uses_items: ['x'],
  missing: ['filo pastry'],
  expiring_items: ['x'],
  uses_expiring_count: 1,
  source: 'url',
};

function fakeRemote(...results: RecipesResult[]) {
  const suggest = vi.fn<RecipesRemote['suggest']>();
  for (const r of results) suggest.mockResolvedValueOnce(r);
  suggest.mockResolvedValue(results.at(-1) ?? { status: 'error' });
  return { suggest };
}

function openRecipes(remote: RecipesRemote | null) {
  window.history.replaceState(null, '', '/recipes');
  return render(<App repository={repo} recipes={remote} auth={null} sync={null} />);
}

beforeEach(() => {
  repo = testRepository();
});

async function stock() {
  await repo.items.create({
    name: 'Spinach',
    location: 'fridge',
    expiry_date: addDays(today, 1),
    expiry_kind: 'use_by',
  });
  await repo.items.create({ name: 'Cumin', location: 'spice_rack' });
}

describe('Recipes view', () => {
  it('suggests recipes on opening, with the source, what you have and what is missing (Req 10.1, 10.3)', async () => {
    await stock();
    const remote = fakeRemote({ status: 'ok', recipes: [pie], cached: false });
    openRecipes(remote);

    expect(screen.getByRole('link', { name: 'Recipes' })).toHaveAttribute('aria-current', 'page');
    const list = await screen.findByRole('list', { name: 'Recipe ideas' });
    const card = within(list).getByRole('listitem', { name: 'Spinach and feta pie' });

    expect(within(card).getByRole('link', { name: 'BBC Good Food' })).toHaveAttribute(
      'href',
      pie.source_url,
    );
    expect(within(card).getByRole('link', { name: /Method on BBC Good Food/ })).toHaveAttribute(
      'target',
      '_blank',
    );
    expect(card).toHaveTextContent('60 min · Serves 4');
    expect(card).toHaveTextContent('Uses 1 expiring item');
    expect(card).toHaveTextContent('You have 2 of 3');
    expect(card).toHaveTextContent('Missing: filo pastry');
    expect(within(card).getByText('Use soon')).toBeInTheDocument();

    // The compact inventory goes to the server, with the expiring flag worked out here.
    expect(remote.suggest).toHaveBeenCalledTimes(1);
    const [items, filters, options] = remote.suggest.mock.calls[0]!;
    expect(items.map((i) => [i.name, i.expiring])).toEqual(
      expect.arrayContaining([
        ['Spinach', true],
        ['Cumin', false],
      ]),
    );
    expect(filters).toEqual({ max_minutes: null, diet: [], only_have: false });
    expect(options).toEqual({ refresh: false });
  });

  it('uses the dietary settings as default filters and sends changed filters (Req 10.4)', async () => {
    await stock();
    await repo.settings.update({ dietary: ['vegetarian'] });
    const remote = fakeRemote({ status: 'ok', recipes: [pie], cached: false });
    openRecipes(remote);

    await screen.findByRole('list', { name: 'Recipe ideas' });
    expect(remote.suggest.mock.calls[0]![1].diet).toEqual(['vegetarian']);
    expect(screen.getByRole('checkbox', { name: 'Vegetarian' })).toBeChecked();

    fireEvent.change(screen.getByRole('combobox', { name: 'Time' }), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Only use what I have' }));
    fireEvent.click(screen.getByRole('button', { name: 'Suggest recipes' }));

    await waitFor(() => expect(remote.suggest).toHaveBeenCalledTimes(2));
    expect(remote.suggest.mock.calls[1]![1]).toEqual({
      max_minutes: 30,
      diet: ['vegetarian'],
      only_have: true,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Other recipes' }));
    await waitFor(() => expect(remote.suggest).toHaveBeenCalledTimes(3));
    expect(remote.suggest.mock.calls[2]![2]).toEqual({ refresh: true });
  });

  it('saves a recipe to favourites and removes it again (Req 10.7)', async () => {
    await stock();
    openRecipes(fakeRemote({ status: 'ok', recipes: [pie], cached: true }));

    fireEvent.click(await screen.findByRole('button', { name: 'Save Spinach and feta pie' }));
    const unsave = await screen.findByRole('button', {
      name: 'Remove Spinach and feta pie from saved',
    });
    expect(unsave).toHaveAttribute('aria-pressed', 'true');

    const [saved] = await repo.recipes.list();
    expect(saved).toMatchObject({
      title: 'Spinach and feta pie',
      source: 'url',
      source_url: pie.source_url,
      minutes: 60,
      steps: [],
      ingredients: [
        { name: 'spinach', quantity: '200 g' },
        { name: 'filo pastry', quantity: '6 sheets' },
        { name: 'olive oil' },
      ],
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Saved (1)' }));
    const savedList = screen.getByRole('list', { name: 'Saved recipes' });
    const card = within(savedList).getByRole('listitem', { name: 'Spinach and feta pie' });
    expect(
      within(card).getByRole('link', { name: /Open recipe on bbcgoodfood.com/ }),
    ).toHaveAttribute('href', pie.source_url);

    fireEvent.click(
      within(card).getByRole('button', { name: 'Remove Spinach and feta pie from saved' }),
    );
    expect(await screen.findByText('No saved recipes yet.')).toBeInTheDocument();
    expect(await repo.recipes.list()).toEqual([]);
  });

  it('"Cooked it" takes the used ingredients out of the inventory (Req 10.6)', async () => {
    const spinach = await repo.items.create({
      name: 'Spinach',
      location: 'fridge',
      quantity: 300,
      unit: 'g',
      expiry_date: addDays(today, 1),
      expiry_kind: 'use_by',
    });
    const feta = await repo.items.create({ name: 'Feta', location: 'fridge', quantity: 1 });
    const nutmeg = await repo.items.create({ name: 'Nutmeg', location: 'spice_rack' });
    const recipe: SuggestedRecipe = {
      ...pie,
      ingredients: [
        { ...pie.ingredients[0]!, item_id: spinach.id },
        { name: 'feta', quantity: '200 g', item_id: feta.id, status: 'have', expiring: false },
        {
          name: 'nutmeg',
          quantity: 'a pinch',
          item_id: nutmeg.id,
          status: 'have',
          expiring: false,
        },
        pie.ingredients[1]!,
      ],
      uses_items: [spinach.id, feta.id, nutmeg.id],
      expiring_items: [spinach.id],
    };
    openRecipes(fakeRemote({ status: 'ok', recipes: [recipe], cached: true }));

    fireEvent.click(await screen.findByRole('button', { name: 'Cooked Spinach and feta pie' }));
    const sheet = screen.getByRole('dialog', { name: 'Cooked Spinach and feta pie?' });
    const used = within(sheet).getByRole('list', { name: 'Ingredients used' });

    // 300 g minus the recipe's 200 g; feta's "1" can't be compared with 200 g, so it's left alone.
    expect(within(used).getByRole('spinbutton', { name: 'Spinach left' })).toHaveValue(100);
    expect(within(used).getByRole('checkbox', { name: /Spinach/ })).toBeChecked();
    expect(within(used).getByRole('checkbox', { name: /Feta/ })).not.toBeChecked();
    expect(within(used).getByRole('checkbox', { name: /Nutmeg/ })).not.toBeChecked();

    fireEvent.click(within(used).getByRole('button', { name: 'Used all the Feta' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Update inventory' }));

    expect(await screen.findByText('Inventory updated: 1 used up, 1 reduced.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await repo.items.get(spinach.id)).toMatchObject({ quantity: 100, status: 'active' });
    expect(await repo.items.get(feta.id)).toMatchObject({ status: 'consumed' });
    expect(await repo.items.get(nutmeg.id)).toMatchObject({ status: 'active' });
  });

  it('shows a message and a retry when the search fails', async () => {
    await stock();
    const remote = fakeRemote(
      { status: 'timeout' },
      { status: 'ok', recipes: [pie], cached: false },
    );
    openRecipes(remote);

    expect(await screen.findByRole('alert')).toHaveTextContent('That took too long');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Recipe ideas' })).toBeInTheDocument();
  });

  it('says so when nothing matches the filters', async () => {
    await stock();
    openRecipes(fakeRemote({ status: 'ok', recipes: [], cached: false }));
    expect(await screen.findByText('No recipes matched those filters.')).toBeInTheDocument();
  });

  it('asks for items first when the inventory is empty, without calling the server', async () => {
    const remote = fakeRemote({ status: 'ok', recipes: [pie], cached: false });
    openRecipes(remote);
    expect(await screen.findByText('Nothing to cook with yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Suggest recipes' })).toBeDisabled();
    expect(remote.suggest).not.toHaveBeenCalled();
  });

  it('explains that suggestions need the online service in a build without one', async () => {
    await stock();
    openRecipes(null);
    expect(await screen.findByText(/need the online service/)).toBeInTheDocument();
  });
});
