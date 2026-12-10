import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompactItem } from './compactInventory';
import {
  check,
  excludedIds,
  focusOn,
  resetRecipeSearch,
  search,
  searchKey,
  setExcluded,
  stateFor,
} from './recipeSearch';
import type { RecipesRemote, SuggestedRecipe } from './remote';

const items: CompactItem[] = [
  {
    id: 'm',
    name: 'Milk',
    category: null,
    location: 'fridge',
    quantity: 1,
    unit: 'L',
    days_left: 1,
    expiring: true,
    opened: false,
  },
];
const filters = { diet: [] };
const recipe = { id: 'r', title: 'Pancakes' } as SuggestedRecipe;

function remote(): {
  lookup: ReturnType<typeof vi.fn>;
  suggest: ReturnType<typeof vi.fn>;
} & RecipesRemote {
  return { lookup: vi.fn(), suggest: vi.fn() } as never;
}

beforeEach(() => resetRecipeSearch());
afterEach(() => vi.useRealTimers());

describe('recipe search store', () => {
  it('keys a snapshot by what is in it and the diet, not by order or quantity', () => {
    const other = [{ ...items[0]!, quantity: 0.5 }];
    expect(searchKey(other, filters)).toBe(searchKey(items, filters));
    expect(searchKey(items, { diet: ['vegan'] })).not.toBe(searchKey(items, filters));
  });

  it('only looks in the cache once per snapshot', async () => {
    const r = remote();
    r.lookup.mockResolvedValue({ status: 'miss' });
    const key = searchKey(items, filters);
    await check(r, key, items, filters);
    await check(r, key, items, filters);
    expect(r.lookup).toHaveBeenCalledTimes(1);
    expect(stateFor(key)).toEqual({ phase: 'miss' });
    expect(r.suggest).not.toHaveBeenCalled();
  });

  it('after a timeout, looks in the cache again, since the server finishes the search', async () => {
    vi.useFakeTimers();
    const r = remote();
    r.suggest.mockResolvedValue({ status: 'timeout' });
    r.lookup.mockResolvedValueOnce({ status: 'miss' }).mockResolvedValue({
      status: 'hit',
      recipes: [recipe],
    });
    const key = searchKey(items, filters);
    const running = search(r, key, items, filters);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stateFor(key).phase).toBe('searching');
    await vi.advanceTimersByTimeAsync(10_000);
    await running;
    expect(stateFor(key)).toEqual({ phase: 'done', recipes: [recipe] });
    expect(localStorage.getItem('shelf-life:recipes-searched')).toBe('1');
  });

  it('Home’s items are never left out', () => {
    setExcluded('m', true);
    expect(excludedIds().has('m')).toBe(true);
    focusOn(['m']);
    expect(excludedIds().has('m')).toBe(false);
  });
});
