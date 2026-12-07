import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { toLocalIsoDate, type SavedRecipe } from '../domain';
import { useRepository } from '../inventory/repositoryContext';
import { useInventory } from '../inventory/useInventory';
import { DIETARY_OPTIONS } from '../settings/options';
import { toCompactInventory } from './compactInventory';
import type { CookedChange } from './cookedIt';
import { CookedItSheet } from './CookedItSheet';
import { SavedRecipeCard, SuggestedRecipeCard } from './RecipeCard';
import { toSavedRecipe } from './savedRecipe';
import {
  DIETS,
  type Diet,
  type RecipeFilters,
  type RecipesFailure,
  type RecipesRemote,
  type SuggestedRecipe,
} from './remote';

const TIME_OPTIONS = [
  { value: '', label: 'Any time' },
  { value: '15', label: '15 min or less' },
  { value: '30', label: '30 min or less' },
  { value: '45', label: '45 min or less' },
  { value: '60', label: '1 hour or less' },
] as const;

const FAILURE_MESSAGES: Record<RecipesFailure, string> = {
  signed_out: 'Sign in (in Settings) to get recipe suggestions.',
  offline: 'You’re offline. Recipe suggestions need a connection.',
  rate_limited: 'That’s a lot of recipe requests. Try again in a little while.',
  unusable: 'Couldn’t find matching recipes this time. Try again, or loosen the filters.',
  timeout: 'That took too long. Try again.',
  error: 'Recipe suggestions aren’t available right now. Try again later.',
};

/** "30 min · Vegetarian · Only what I have", or "None" for the defaults. */
function describeFilters(filters: RecipeFilters): string {
  const parts: string[] = [];
  if (filters.max_minutes !== null) parts.push(`${filters.max_minutes} min`);
  for (const option of DIETARY_OPTIONS) {
    if (filters.diet.includes(option.id)) parts.push(option.label);
  }
  if (filters.only_have) parts.push('Only what I have');
  return parts.length ? parts.join(' · ') : 'None';
}

type Load =
  | { state: 'idle' }
  | { state: 'loading'; refresh: boolean }
  | { state: 'done'; recipes: SuggestedRecipe[] }
  | { state: 'failed'; reason: RecipesFailure };

type Tab = 'suggestions' | 'saved';

interface Props {
  /** `null` when this build has no backend. */
  remote: RecipesRemote | null;
}

/**
 * Real recipes from cooking sites that use what's in the inventory, expiring
 * items first (task 16, Req 10.1–10.5, 10.7, 10.9, ADR-0006), "Cooked it" to
 * take the ingredients out of the inventory (task 17, Req 10.6), and the
 * user's saved favourites.
 */
export function RecipesScreen({ remote }: Props) {
  const repo = useRepository();
  const { items, soonDays } = useInventory();
  const [tab, setTab] = useState<Tab>('suggestions');
  const [filters, setFilters] = useState<RecipeFilters | null>(null);
  const [load, setLoad] = useState<Load>({ state: 'idle' });
  const [saved, setSaved] = useState<SavedRecipe[]>([]);
  const [cooking, setCooking] = useState<SuggestedRecipe | null>(null);
  const [cookedMessage, setCookedMessage] = useState<string | null>(null);
  const ids = { time: useId(), tabs: useId() };
  const requestId = useRef(0);
  const autoLoaded = useRef(false);

  // Dietary settings are the default filters (Req 10.4).
  useEffect(() => {
    let cancelled = false;
    void repo.settings.get().then((settings) => {
      if (cancelled) return;
      const diet = DIETS.filter((d) => settings.dietary.includes(d));
      setFilters((current) => current ?? { max_minutes: null, diet, only_have: false });
    });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  useEffect(() => repo.watch(() => repo.recipes.list(), setSaved), [repo]);

  const usable = items ? toCompactInventory(items, toLocalIsoDate(), soonDays) : null;

  const suggest = useCallback(
    async (refresh: boolean) => {
      if (!remote || !filters || !items) return;
      const inventory = toCompactInventory(items, toLocalIsoDate(), soonDays);
      if (inventory.length === 0) return;
      const id = ++requestId.current;
      setLoad({ state: 'loading', refresh });
      const result = await remote.suggest(inventory, filters, { refresh });
      if (id !== requestId.current) return;
      setLoad(
        result.status === 'ok'
          ? { state: 'done', recipes: result.recipes }
          : { state: 'failed', reason: result.status },
      );
    },
    [remote, filters, items, soonDays],
  );

  // Req 10.1: opening Recipes suggests recipes straight away. A repeat visit with
  // the same inventory is answered from the server's cache.
  useEffect(() => {
    if (autoLoaded.current || !filters || !items || !remote) return;
    autoLoaded.current = true;
    void suggest(false);
  }, [filters, items, remote, suggest]);

  function updateFilters(patch: Partial<RecipeFilters>) {
    setFilters((current) => (current ? { ...current, ...patch } : current));
  }

  async function toggleSave(recipe: SuggestedRecipe) {
    const existing = await repo.recipes.findByTitle(recipe.title);
    if (existing) await repo.recipes.remove(existing.id);
    else await repo.recipes.save(toSavedRecipe(recipe));
  }

  // Req 10.6: applied through the repository, so each change syncs like a manual edit.
  async function applyCooked(changes: CookedChange[]) {
    for (const change of changes) {
      if (change.kind === 'finish') await repo.items.finish(change.itemId, 'consumed');
      else await repo.items.update(change.itemId, { quantity: change.quantity });
    }
    const finished = changes.filter((c) => c.kind === 'finish').length;
    const reduced = changes.length - finished;
    const parts = [
      finished > 0 && `${finished} used up`,
      reduced > 0 && `${reduced} reduced`,
    ].filter(Boolean);
    setCookedMessage(`Inventory updated: ${parts.join(', ')}.`);
    setCooking(null);
  }

  const savedTitles = new Set(saved.map((r) => r.title.toLowerCase()));
  const loading = load.state === 'loading';

  return (
    <div className="recipes">
      <div className="tabs" role="tablist" aria-label="Recipes">
        {(['suggestions', 'saved'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`${ids.tabs}-${t}`}
            aria-selected={tab === t}
            aria-controls={`${ids.tabs}-${t}-panel`}
            className="tab"
            onClick={() => setTab(t)}
          >
            {t === 'suggestions' ? 'Ideas' : `Saved (${saved.length})`}
          </button>
        ))}
      </div>

      {tab === 'saved' ? (
        <section
          role="tabpanel"
          id={`${ids.tabs}-saved-panel`}
          aria-labelledby={`${ids.tabs}-saved`}
        >
          {saved.length === 0 ? (
            <div className="empty-state">
              <p>No saved recipes yet.</p>
              <p className="muted">Tap “Save” on a recipe idea to keep it here.</p>
            </div>
          ) : (
            <ul className="recipe-list" aria-label="Saved recipes">
              {saved.map((recipe) => (
                <SavedRecipeCard
                  key={recipe.id}
                  recipe={recipe}
                  onRemove={() => void repo.recipes.remove(recipe.id)}
                />
              ))}
            </ul>
          )}
        </section>
      ) : (
        <section
          role="tabpanel"
          id={`${ids.tabs}-suggestions-panel`}
          aria-labelledby={`${ids.tabs}-suggestions`}
        >
          {filters && (
            <details className="recipe-filter-panel">
              <summary>
                Filters <span className="muted">· {describeFilters(filters)}</span>
              </summary>
              <form
                className="recipe-filters"
                aria-label="Recipe filters"
                onSubmit={(e) => {
                  e.preventDefault();
                  void suggest(false);
                }}
              >
                <label className="field" htmlFor={ids.time}>
                  <span>Time</span>
                  <select
                    id={ids.time}
                    value={filters.max_minutes === null ? '' : String(filters.max_minutes)}
                    onChange={(e) =>
                      updateFilters({ max_minutes: e.target.value ? Number(e.target.value) : null })
                    }
                  >
                    {TIME_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset className="recipe-diets">
                  <legend>Diet</legend>
                  {DIETARY_OPTIONS.map((option) => (
                    <label key={option.id} className="check">
                      <input
                        type="checkbox"
                        checked={filters.diet.includes(option.id)}
                        onChange={(e) =>
                          updateFilters({
                            diet: e.target.checked
                              ? [...filters.diet, option.id as Diet]
                              : filters.diet.filter((d) => d !== option.id),
                          })
                        }
                      />
                      {option.label}
                    </label>
                  ))}
                </fieldset>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={filters.only_have}
                    onChange={(e) => updateFilters({ only_have: e.target.checked })}
                  />
                  Only use what I have
                </label>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="button"
                    disabled={!remote || loading || !usable?.length}
                  >
                    Suggest recipes
                  </button>
                </div>
              </form>
            </details>
          )}

          <p className="muted recipe-note">
            Recipes come from cooking sites such as Jamie Oliver and RecipeTin Eats, found by AI to
            match what you have. Each one links to its source for the method. Check the original for
            allergens.
          </p>

          {!remote ? (
            <p className="muted">
              Recipe suggestions need the online service, which this build doesn’t have.
            </p>
          ) : usable !== null && usable.length === 0 ? (
            <div className="empty-state">
              <p>Nothing to cook with yet.</p>
              <p className="muted">Add some items to your inventory to get recipe ideas.</p>
            </div>
          ) : loading ? (
            <p className="muted" role="status">
              {load.refresh ? 'Looking for other recipes…' : 'Searching recipe sites…'} This can
              take a minute or two.
            </p>
          ) : load.state === 'failed' ? (
            <div role="alert">
              <p className="form-error">{FAILURE_MESSAGES[load.reason]}</p>
              {load.reason !== 'signed_out' && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void suggest(false)}
                >
                  Try again
                </button>
              )}
            </div>
          ) : load.state === 'done' ? (
            load.recipes.length === 0 ? (
              <div className="empty-state" role="status">
                <p>No recipes matched those filters.</p>
                <p className="muted">Try a longer time, or turn off “Only use what I have”.</p>
              </div>
            ) : (
              <>
                {cookedMessage && (
                  <p className="cooked-message" role="status">
                    {cookedMessage}
                  </p>
                )}
                <ul className="recipe-list" aria-label="Recipe ideas">
                  {load.recipes.map((recipe) => (
                    <SuggestedRecipeCard
                      key={recipe.id}
                      recipe={recipe}
                      saved={savedTitles.has(recipe.title.toLowerCase())}
                      onToggleSave={() => void toggleSave(recipe)}
                      onCooked={() => {
                        setCookedMessage(null);
                        setCooking(recipe);
                      }}
                    />
                  ))}
                </ul>
                <div className="form-actions">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => void suggest(true)}
                  >
                    Other recipes
                  </button>
                </div>
              </>
            )
          ) : null}
        </section>
      )}

      {cooking && items && (
        <CookedItSheet
          recipe={cooking}
          items={items}
          onApply={applyCooked}
          onClose={() => setCooking(null)}
        />
      )}
    </div>
  );
}
