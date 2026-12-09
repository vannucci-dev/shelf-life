import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import { addDays, toLocalIsoDate } from '../domain';
import { testRepository } from '../test/repository.ts';
import { resetRecipeSearch } from './recipeSearch';
import type { LookupResult, RecipesRemote, RecipesResult, SuggestedRecipe } from './remote';

let repo: Repository;
const today = toLocalIsoDate();

const pie: SuggestedRecipe = {
  id: 'jamieoliver.com/recipes/spinach-feta-pie',
  title: 'Spinach and feta pie',
  source_url: 'https://www.jamieoliver.com/recipes/spinach-feta-pie',
  source_name: 'Jamie Oliver',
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

function fakeRemote(lookup: LookupResult, ...results: RecipesResult[]) {
  const suggest = vi.fn<RecipesRemote['suggest']>();
  for (const r of results) suggest.mockResolvedValueOnce(r);
  suggest.mockResolvedValue(results.at(-1) ?? { status: 'error' });
  return { lookup: vi.fn<RecipesRemote['lookup']>().mockResolvedValue(lookup), suggest };
}

function openRecipes(remote: RecipesRemote | null) {
  window.history.replaceState(null, '', '/recipes');
  return render(<App repository={repo} recipes={remote} auth={null} sync={null} />);
}

beforeEach(() => {
  repo = testRepository();
  resetRecipeSearch();
  localStorage.clear();
});

async function stock() {
  const spinach = await repo.items.create({
    name: 'Spinach',
    location: 'fridge',
    expiry_date: addDays(today, 1),
    expiry_kind: 'use_by',
  });
  await repo.items.create({ name: 'Cumin', location: 'spice_rack' });
  return spinach;
}

describe('Recipes', () => {
  it('shows the household’s cached ideas on opening, without a new search (Req 10.1, 10.3)', async () => {
    await stock();
    const remote = fakeRemote({ status: 'hit', recipes: [pie] });
    openRecipes(remote);

    expect(screen.getByRole('link', { name: 'Recipes' })).toHaveAttribute('aria-current', 'page');
    const list = await screen.findByRole('list', { name: 'Recipe ideas' });
    const card = within(list).getByRole('listitem', { name: 'Spinach and feta pie' });
    expect(card).toHaveTextContent('60 min · serves 4');
    expect(card).toHaveTextContent('Uses Spinach');
    const link = within(card).getByRole('link', { name: 'Open on Jamie Oliver' });
    expect(link).toHaveAttribute('href', pie.source_url);
    expect(link).toHaveAttribute('target', '_blank');

    fireEvent.click(within(card).getByRole('button', { name: 'Ingredients (3)' }));
    expect(within(card).getByRole('list', { name: 'You have' })).toHaveTextContent(
      'Spinach 200 g (use soon)',
    );
    expect(within(card).getByRole('list', { name: 'Staples' })).toHaveTextContent('Olive oil');
    expect(within(card).getByRole('list', { name: 'Missing' })).toHaveTextContent(
      'Filo pastry 6 sheets',
    );

    // Expiring items are offered as chips to leave out.
    expect(screen.getByRole('button', { name: 'Spinach' })).toHaveAttribute('aria-pressed', 'true');
    expect(remote.suggest).not.toHaveBeenCalled();
    const [items, filters] = remote.lookup.mock.calls[0]!;
    expect(items.map((i) => [i.name, i.expiring]).sort()).toEqual([
      ['Cumin', false],
      ['Spinach', true],
    ]);
    expect(filters).toEqual({ diet: [] });
  });

  it('on a miss lists the food to search with and waits for Search (Req 10.1)', async () => {
    await stock();
    await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      quantity: 1,
      unit: 'L',
      expiry_date: today,
      expiry_kind: 'use_by',
    });
    const remote = fakeRemote({ status: 'miss' }, { status: 'ok', recipes: [pie], cached: false });
    openRecipes(remote);

    const group = await screen.findByRole('group', { name: 'Search with these' });
    const rows = within(group).getAllByRole('checkbox');
    // Soonest first, with how long each has left.
    expect(rows.map((r) => r.textContent)).toEqual([
      'Milk1 L · FridgeToday',
      'SpinachFridge1 day',
      'CuminSpice rack',
    ]);
    expect(remote.suggest).not.toHaveBeenCalled();

    // Unticking leaves an item out of the search.
    fireEvent.click(within(group).getByRole('checkbox', { name: /Cumin/ }));
    expect(within(group).getByRole('checkbox', { name: /Cumin/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Search recipes' }));

    expect(await screen.findByRole('list', { name: 'Recipe ideas' })).toBeInTheDocument();
    expect(remote.suggest).toHaveBeenCalledTimes(1);
    const [items, , options] = remote.suggest.mock.calls[0]!;
    expect(items.map((i) => i.name).sort()).toEqual(['Milk', 'Spinach']);
    expect(options).toEqual({ refresh: false });
  });

  it('keeps searching when you leave the screen, and shows the result on return (Req 10.11)', async () => {
    await stock();
    let finish: (r: RecipesResult) => void = () => {};
    const remote = fakeRemote({ status: 'miss' });
    remote.suggest.mockReset();
    remote.suggest.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    openRecipes(remote);

    fireEvent.click(await screen.findByRole('button', { name: 'Search recipes' }));
    expect(
      await screen.findByRole('heading', { name: 'Finding recipes for Spinach' }),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('link', { name: 'Inventory' }));
    await screen.findByRole('heading', { name: 'Inventory' });
    await act(async () => finish({ status: 'ok', recipes: [pie], cached: false }));

    fireEvent.click(screen.getByRole('link', { name: 'Recipes' }));
    expect(await screen.findByRole('list', { name: 'Recipe ideas' })).toBeInTheDocument();
    expect(remote.suggest).toHaveBeenCalledTimes(1);
  });

  it('says the food changed when an earlier search no longer matches', async () => {
    await stock();
    localStorage.setItem('shelf-life:recipes-searched', '1');
    openRecipes(fakeRemote({ status: 'miss' }));
    expect(await screen.findByText(/Your food changed since the last search/)).toBeInTheDocument();
  });

  it('sends the diet from Settings (Req 10.4) and finds other recipes on request', async () => {
    await stock();
    await repo.settings.update({ dietary: ['vegetarian'] });
    const remote = fakeRemote(
      { status: 'hit', recipes: [pie] },
      { status: 'ok', recipes: [pie], cached: false },
    );
    openRecipes(remote);

    fireEvent.click(await screen.findByRole('button', { name: 'Find other recipes' }));
    await waitFor(() => expect(remote.suggest).toHaveBeenCalledTimes(1));
    expect(remote.lookup.mock.calls[0]![1]).toEqual({ diet: ['vegetarian'] });
    expect(remote.suggest.mock.calls[0]![1]).toEqual({ diet: ['vegetarian'] });
    expect(remote.suggest.mock.calls[0]![2]).toEqual({ refresh: true });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('leaving an expiring item out from the chips looks again for that set', async () => {
    await stock();
    const remote = fakeRemote({ status: 'hit', recipes: [pie] });
    openRecipes(remote);
    await screen.findByRole('list', { name: 'Recipe ideas' });

    remote.lookup.mockResolvedValue({ status: 'miss' });
    fireEvent.click(screen.getByRole('button', { name: 'Spinach' }));
    const group = await screen.findByRole('group', { name: 'Search with these' });
    expect(within(group).getByRole('checkbox', { name: /Spinach/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(remote.lookup.mock.calls[1]![0].map((i) => i.name)).toEqual(['Cumin']);
  });

  it('saves a recipe, and the Saved tab matches it against your food (Req 10.7)', async () => {
    await stock();
    openRecipes(fakeRemote({ status: 'hit', recipes: [pie] }));
    expect(await screen.findByRole('tab', { name: 'Saved' })).toBeDisabled();

    fireEvent.click(await screen.findByRole('button', { name: 'Save Spinach and feta pie' }));
    expect(
      await screen.findByRole('button', { name: 'Remove Spinach and feta pie from saved' }),
    ).toHaveAttribute('aria-pressed', 'true');
    const [saved] = await repo.recipes.list();
    expect(saved).toMatchObject({
      title: 'Spinach and feta pie',
      source_url: pie.source_url,
      minutes: 60,
      ingredients: [
        { name: 'spinach', quantity: '200 g' },
        { name: 'filo pastry', quantity: '6 sheets' },
        { name: 'olive oil' },
      ],
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Saved (1)' }));
    const list = screen.getByRole('list', { name: 'Saved recipes' });
    const card = within(list).getByRole('listitem', { name: 'Spinach and feta pie' });
    expect(card).toHaveTextContent(/60 min · saved \d+ \w+/);
    expect(card).toHaveTextContent('Uses Spinach');
    expect(within(card).getByRole('link', { name: 'Open on jamieoliver.com' })).toHaveAttribute(
      'href',
      pie.source_url,
    );

    fireEvent.click(
      within(card).getByRole('button', { name: 'Remove Spinach and feta pie from saved' }),
    );
    await waitFor(async () => expect(await repo.recipes.list()).toEqual([]));
    expect(await screen.findByRole('tab', { name: 'Ideas' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('"Cooked it" takes the food used out of the inventory (Req 10.6)', async () => {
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
    openRecipes(fakeRemote({ status: 'hit', recipes: [recipe] }));

    const card = await screen.findByRole('listitem', { name: 'Spinach and feta pie' });
    fireEvent.click(within(card).getByRole('button', { name: 'Ingredients (4)' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Cooked Spinach and feta pie' }));
    const sheet = screen.getByRole('dialog', { name: 'Cooked it? Nice.' });

    // 300 g minus the recipe's 200 g; feta's "1" can't be compared with 200 g, so None.
    const spinachRow = within(sheet).getByRole('group', { name: 'How much Spinach' });
    expect(within(spinachRow).getByRole('button', { name: 'Some' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(sheet).getByRole('spinbutton', { name: 'Spinach left' })).toHaveValue(100);
    const fetaRow = within(sheet).getByRole('group', { name: 'How much Feta' });
    expect(within(fetaRow).getByRole('button', { name: 'None' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Nutmeg has no quantity, so only Used all or None.
    const nutmegRow = within(sheet).getByRole('group', { name: 'How much Nutmeg' });
    expect(within(nutmegRow).queryByRole('button', { name: 'Some' })).not.toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Less Spinach left' }));
    expect(within(sheet).getByRole('spinbutton', { name: 'Spinach left' })).toHaveValue(50);
    fireEvent.click(within(fetaRow).getByRole('button', { name: 'Used all' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Update 2 items' }));

    expect(await screen.findByText('2 items updated')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await repo.items.get(spinach.id)).toMatchObject({ quantity: 50, status: 'active' });
    expect(await repo.items.get(feta.id)).toMatchObject({ status: 'consumed' });
    expect(await repo.items.get(nutmeg.id)).toMatchObject({ status: 'active' });
  });

  it('shows a message and retries the search that failed', async () => {
    await stock();
    const remote = fakeRemote(
      { status: 'miss' },
      { status: 'rate_limited' },
      { status: 'ok', recipes: [pie], cached: false },
    );
    openRecipes(remote);

    fireEvent.click(await screen.findByRole('button', { name: 'Search recipes' }));
    expect(
      await screen.findByRole('heading', { name: 'You’ve searched a lot today' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Recipe ideas' })).toBeInTheDocument();
    expect(remote.suggest).toHaveBeenCalledTimes(2);
  });

  it('says so when nothing matched', async () => {
    await stock();
    openRecipes(fakeRemote({ status: 'miss' }, { status: 'ok', recipes: [], cached: false }));
    fireEvent.click(await screen.findByRole('button', { name: 'Search recipes' }));
    expect(await screen.findByRole('heading', { name: 'No good matches' })).toBeInTheDocument();
  });

  it('needs a connection when offline (RecipesOffline)', async () => {
    await stock();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const remote = fakeRemote({ status: 'miss' });
      openRecipes(remote);
      expect(
        await screen.findByRole('heading', { name: 'Recipes need a connection' }),
      ).toBeInTheDocument();
      expect(remote.lookup).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });

  it('asks for food first when the kitchen is empty, without calling the server', async () => {
    const remote = fakeRemote({ status: 'miss' });
    openRecipes(remote);
    const empty = await screen.findByRole('region', { name: 'What’s cooking?' });
    fireEvent.click(within(empty).getByRole('button', { name: 'Add food' }));
    expect(await screen.findByRole('dialog', { name: 'Add food' })).toBeInTheDocument();
    expect(remote.lookup).not.toHaveBeenCalled();
  });

  it('explains that recipes need the online service in a build without one', async () => {
    await stock();
    openRecipes(null);
    expect(await screen.findByText(/need the online service/)).toBeInTheDocument();
  });
});
