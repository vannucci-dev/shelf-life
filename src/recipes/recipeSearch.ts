import { useSyncExternalStore } from 'react';
import type { CompactItem } from './compactInventory';
import type { RecipeFilters, RecipesFailure, RecipesRemote, SuggestedRecipe } from './remote';

/**
 * The recipe search, kept outside the Recipes screen (design §4.3 step 2,
 * Req 10.11) so it keeps going while the user is elsewhere in the app, and
 * the screen picks up the loader or the result when they come back.
 *
 * Each inventory snapshot (what's in it, which items are left out, the diet)
 * has its own state, like the server's cache key. Opening Recipes only ever
 * does a free cache-only lookup; Claude is asked only when the user presses
 * Search (Req 10.1).
 */

export type SearchFailure = RecipesFailure | 'no_matches';

export type SearchState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'miss' }
  | { phase: 'searching'; startedAt: number }
  | { phase: 'done'; recipes: SuggestedRecipe[] }
  | { phase: 'failed'; reason: SearchFailure; during: 'lookup' | 'search' };

const IDLE: SearchState = { phase: 'idle' };

/** After a client timeout the server keeps going (it runs as a background task), so look again. */
// Every 10 s, so a server answer that lands just after the phone gave up shows quickly.
const TIMEOUT_RECHECKS_MS = [10_000, 10_000, 10_000, 10_000, 10_000, 10_000];

/** Set after the first search, so later misses can say "your food changed". */
const SEARCHED_KEY = 'shelf-life:recipes-searched';

let states = new Map<string, SearchState>();
let excluded = new Set<string>();
let focus: string[] = [];
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version++;
  for (const listener of listeners) listener();
}

function set(key: string, state: SearchState) {
  states.set(key, state);
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The cache key of one request: same idea as the server's, minus the hashing. */
export function searchKey(items: readonly CompactItem[], filters: RecipeFilters): string {
  const parts = [...items]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((i) => [i.id, i.name, i.location, i.expiring, i.opened]);
  return JSON.stringify({ items: parts, diet: [...filters.diet].sort() });
}

export function stateFor(key: string): SearchState {
  return states.get(key) ?? IDLE;
}

/** Item ids the user left out of the search. Kept while the app is open. */
export function excludedIds(): ReadonlySet<string> {
  return excluded;
}

export function setExcluded(id: string, out: boolean) {
  const next = new Set(excluded);
  if (out) next.add(id);
  else next.delete(id);
  excluded = next;
  emit();
}

/**
 * Ticking in "Search with these" changes the snapshot, but there's no need to
 * look in the cache for each tick: Search checks the cache first anyway. So
 * the new snapshot starts as a miss, and the list stays on screen.
 */
export function markMiss(key: string) {
  if (!states.has(key)) states.set(key, { phase: 'miss' });
}

/** Items Home's "Find recipes for these" sent over: listed first, and never left out. */
export function focusedIds(): readonly string[] {
  return focus;
}

export function focusOn(ids: readonly string[]) {
  focus = [...ids];
  const next = new Set(excluded);
  for (const id of ids) next.delete(id);
  excluded = next;
  emit();
}

export function hasSearchedBefore(): boolean {
  try {
    return localStorage.getItem(SEARCHED_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberSearched() {
  try {
    localStorage.setItem(SEARCHED_KEY, '1');
  } catch {
    // Private mode: the wording just stays the first-time one.
  }
}

/**
 * Looks for a cached answer, unless this snapshot already has one, a search is
 * running or a lookup is in flight. Never calls Claude.
 */
export async function check(
  remote: RecipesRemote,
  key: string,
  items: readonly CompactItem[],
  filters: RecipeFilters,
  { force = false } = {},
): Promise<void> {
  const current = stateFor(key).phase;
  if (current === 'checking' || current === 'searching') return;
  if (!force && (current === 'done' || current === 'miss')) return;
  set(key, { phase: 'checking' });
  const result = await remote.lookup(items, filters);
  if (stateFor(key).phase !== 'checking') return; // A search started meanwhile.
  if (result.status === 'hit') set(key, { phase: 'done', recipes: result.recipes });
  else if (result.status === 'miss') set(key, { phase: 'miss' });
  else set(key, { phase: 'failed', reason: result.status, during: 'lookup' });
}

/** Asks Claude for recipes (this one costs money), then keeps the answer for this snapshot. */
export async function search(
  remote: RecipesRemote,
  key: string,
  items: readonly CompactItem[],
  filters: RecipeFilters,
  { refresh = false } = {},
): Promise<void> {
  if (stateFor(key).phase === 'searching') return;
  set(key, { phase: 'searching', startedAt: Date.now() });
  const result = await remote.suggest(items, filters, { refresh });
  if (result.status === 'ok') {
    rememberSearched();
    set(
      key,
      result.recipes.length > 0
        ? { phase: 'done', recipes: result.recipes }
        : { phase: 'failed', reason: 'no_matches', during: 'search' },
    );
    return;
  }
  if (result.status === 'timeout') {
    // The phone gave up waiting, but the server finishes and caches its answer.
    for (const wait of TIMEOUT_RECHECKS_MS) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      const again = await remote.lookup(items, filters);
      if (again.status === 'hit') {
        rememberSearched();
        set(key, { phase: 'done', recipes: again.recipes });
        return;
      }
      if (again.status !== 'miss') break;
    }
  }
  set(key, {
    phase: 'failed',
    reason: result.status === 'unusable' ? 'no_matches' : result.status,
    during: 'search',
  });
}

/** Re-renders on every change to the store. */
export function useRecipeSearchVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}

/** Tests only: forget every search, exclusion and focus. */
export function resetRecipeSearch() {
  states = new Map();
  excluded = new Set();
  focus = [];
  emit();
}
