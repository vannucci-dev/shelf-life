import { expect, test, type Page } from '@playwright/test';
import { USER, fakeBackend, type FakeBackend, type FunctionCall } from '../backend/fakeBackend';
import type { CompactItem } from '../../src/recipes/compactInventory';
import { ALEX, BOARD_DATE, seedSamples } from './sampleData';

/**
 * Captures for the side-by-side check against the design canvas (design §11.4),
 * task 29: Recipes, RecipesStale, RecipesLoading, RecipesEmpty, RecipesOffline,
 * RecipesSaved and CookedIt. Run with `npm run screens`; PNGs land in
 * `screens/task-29/`. Review aids, not tests.
 */

test.use({ serviceWorkers: 'block' });

function ideas(items: CompactItem[]) {
  const id = (name: string) => items.find((i) => i.name === name)?.id ?? null;
  const have = (name: string, quantity: string | null, expiring = false) => ({
    name,
    quantity,
    item_id: id(name.charAt(0).toUpperCase() + name.slice(1)),
    status: 'have',
    expiring,
  });
  const missing = (name: string, quantity: string | null = null) => ({
    name,
    quantity,
    item_id: null,
    status: 'missing',
    expiring: false,
  });
  const recipe = (
    n: number,
    title: string,
    minutes: number,
    servings: number,
    site: string,
    ingredients: ReturnType<typeof have>[],
  ) => ({
    id: `r${n}`,
    title,
    source_url: `https://www.example.com/recipes/${n}`,
    source_name: site,
    summary: '',
    minutes,
    servings,
    tags: [],
    ingredients,
    uses_items: ingredients.flatMap((i) => (i.item_id ? [i.item_id] : [])),
    missing: ingredients.filter((i) => i.status === 'missing').map((i) => i.name),
    expiring_items: ingredients.flatMap((i) => (i.expiring && i.item_id ? [i.item_id] : [])),
    uses_expiring_count: ingredients.filter((i) => i.expiring).length,
    source: 'url',
  });
  return [
    recipe(1, 'Curry pie with a crisp milk mash', 35, 4, 'Jamie Oliver', [
      have('milk', '300 ml', true),
      have('leftover curry', '2 portions', true),
      missing('potatoes', '800 g'),
    ]),
    recipe(2, 'Fluffy milk pancakes', 20, 2, 'RecipeTin Eats', [
      have('milk', '250 ml', true),
      missing('flour', '150 g'),
      missing('eggs', '2'),
    ]),
    recipe(3, 'Curry and rice bake', 45, 4, 'Delicious', [
      have('leftover curry', '2 portions', true),
      have('basmati rice', '200 g'),
    ]),
  ];
}

type Mode = 'hit' | 'miss';

async function open(page: Page, mode: Mode, only?: readonly string[]) {
  await page.clock.setFixedTime(BOARD_DATE);
  const backend = await fakeBackend(page, {
    functions: {
      recipes: (call: FunctionCall) => {
        const body = call.body as { items: CompactItem[]; cache_only?: boolean };
        if (body.cache_only && mode === 'miss') return { json: { recipes: null, cached: false } };
        return { json: { recipes: ideas(body.items), cached: !!body.cache_only } };
      },
    },
  });
  seedSamples(backend, only);
  seedSaved(backend);
  await page.goto('/recipes');
  await page.evaluate(() => document.fonts.ready);
  return backend;
}

function seedSaved(backend: FakeBackend) {
  const saved = [
    {
      id: '5a3e0c1d-0000-4000-8000-1000000000a1',
      owner_id: ALEX,
      title: 'Spinach and milk risotto',
      minutes: 35,
      ingredients: [
        { name: 'milk', quantity: '1 L' },
        { name: 'spinach' },
        { name: 'onion' },
        { name: 'olive oil' },
        { name: 'salt and pepper' },
        { name: 'chicken thighs', quantity: '500 g' },
        { name: 'parmesan' },
      ],
      created_at: '2026-12-03T18:00:00.000Z',
    },
    {
      id: '5a3e0c1d-0000-4000-8000-1000000000a2',
      owner_id: USER.id,
      title: 'Peas and cheddar fritters',
      minutes: 20,
      ingredients: [
        { name: 'peas', quantity: '300 g' },
        { name: 'cheddar', quantity: '100 g' },
        { name: 'flour' },
        { name: 'eggs', quantity: '2' },
      ],
      created_at: '2026-12-01T18:00:00.000Z',
    },
  ];
  for (const s of saved) {
    backend.insertRemote('saved_recipes', {
      ...s,
      steps: [],
      tags: [],
      source: 'url',
      source_url: `https://www.example.com/saved/${s.id.slice(-2)}`,
      updated_at: s.created_at,
      deleted_at: null,
      field_updated_at: {},
    });
  }
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `screens/task-29/${name}.png` });
}

test('Recipes: cached ideas', async ({ page }) => {
  await open(page, 'hit');
  await expect(page.getByRole('list', { name: 'Recipe ideas' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Saved (2)' })).toBeVisible();
  await shot(page, 'recipes');
});

test('RecipesStale: search with these', async ({ page }) => {
  await open(page, 'miss');
  const list = page.getByRole('group', { name: 'Search with these' });
  await list.getByRole('checkbox', { name: /Peas/ }).click();
  await shot(page, 'recipes-stale');
});

test('RecipesLoading: the skeleton', async ({ page }) => {
  await open(page, 'miss');
  // Hold the search itself, so the loader stays up.
  await page.route('**/functions/v1/recipes', async (route) => {
    const body = route.request().postDataJSON() as { cache_only?: boolean };
    if (body.cache_only) return route.fallback();
  });
  const list = page.getByRole('group', { name: 'Search with these' });
  await list.getByRole('checkbox', { name: /Peas/ }).click();
  await page.getByRole('button', { name: 'Search recipes' }).click();
  await expect(page.getByRole('heading', { name: /Finding recipes for/ })).toBeVisible();
  await shot(page, 'recipes-loading');
});

test('RecipesEmpty: nothing to cook with', async ({ page }) => {
  await page.clock.setFixedTime(BOARD_DATE);
  await fakeBackend(page);
  await page.goto('/recipes');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('heading', { name: 'What’s cooking?' })).toBeVisible();
  await shot(page, 'recipes-empty');
});

test('RecipesOffline', async ({ page, context }) => {
  await open(page, 'miss');
  await expect(page.getByRole('group', { name: 'Search with these' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole('heading', { name: 'Recipes need a connection' })).toBeVisible();
  await shot(page, 'recipes-offline');
});

test('RecipesSaved', async ({ page }) => {
  await open(page, 'hit');
  await page.getByRole('tab', { name: 'Saved (2)' }).click();
  const card = page.getByRole('listitem', { name: 'Spinach and milk risotto' });
  await card.getByRole('button', { name: /Ingredients/ }).click();
  await shot(page, 'recipes-saved');
});

test('CookedIt', async ({ page }) => {
  await open(page, 'hit');
  const card = page.getByRole('listitem', { name: 'Curry pie with a crisp milk mash' });
  await card.getByRole('button', { name: /Ingredients/ }).click();
  await card.getByRole('button', { name: /^Cooked / }).click();
  const sheet = page.getByRole('dialog', { name: 'Cooked it? Nice.' });
  // The sample items have no units, so pick what the board shows by hand.
  await sheet
    .getByRole('group', { name: 'How much Milk' })
    .getByRole('button', { name: 'Some' })
    .click();
  await sheet
    .getByRole('group', { name: 'How much Leftover curry' })
    .getByRole('button', { name: 'Used all' })
    .click();
  await shot(page, 'cooked-it');
});
