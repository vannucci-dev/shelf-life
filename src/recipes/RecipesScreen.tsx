import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { toLocalIsoDate, type SavedRecipe } from '../domain';
import { useAddedBy } from '../household/members';
import { useRepository } from '../inventory/repositoryContext';
import { useInventory } from '../inventory/useInventory';
import {
  BarcodeIcon,
  Button,
  CheckIcon,
  PotIcon,
  SegmentedControl,
  WarningIcon,
  WifiOffIcon,
} from '../ui';

import { toCompactInventory } from './compactInventory';
import type { CookedChange } from './cookedIt';
import { CookedItSheet } from './CookedItSheet';
import { RecipeCard, RecipeCardSkeletons } from './RecipeCard';
import {
  check,
  excludedIds,
  focusedIds,
  hasSearchedBefore,
  markMiss,
  search,
  searchKey,
  setExcluded,
  stateFor,
  useRecipeSearchVersion,
  type SearchFailure,
  type SearchState,
} from './recipeSearch';
import { savedAsSuggestion } from './savedMatch';
import { toSavedRecipe } from './savedRecipe';
import {
  DIETS,
  type Diet,
  type RecipeFilters,
  type RecipesRemote,
  type SuggestedRecipe,
} from './remote';
import { orderForSearch } from './recipeText';
import { SearchWith } from './SearchWith';
import { RecipesLoading } from './RecipesLoading';

type Tab = 'ideas' | 'saved';

interface Props {
  /** `null` when this build has no backend. */
  remote: RecipesRemote | null;
  online: boolean;
  /** Opens the Add food sheet, from the empty state. */
  onAddFood: () => void;
  /** Shows a toast, e.g. after "Cooked it". */
  onNotice: (text: string) => void;
}

const FAILURES: Record<SearchFailure, { title: string; text: string }> = {
  offline: {
    title: 'Recipes need a connection',
    text: 'We search recipe sites live, so this only works online. Your saved recipes are still here.',
  },
  timeout: {
    title: 'That took too long',
    text: 'The recipe sites were slow to answer. Try again.',
  },
  no_matches: {
    title: 'No good matches',
    text: 'Nothing published used enough of your food. Try leaving fewer items out.',
  },
  unusable: {
    title: 'No good matches',
    text: 'Nothing published used enough of your food. Try leaving fewer items out.',
  },
  rate_limited: {
    title: 'You’ve searched a lot today',
    text: 'Each search costs a little, so there’s a daily limit. Try again later.',
  },
  signed_out: {
    title: 'Sign in for recipe ideas',
    text: 'Recipes are found online for your account. Sign in from Settings.',
  },
  error: {
    title: 'Recipes aren’t available right now',
    text: 'Something went wrong on our side. Try again in a little while.',
  },
};

/** "35 min · serves 4" for an idea. */
function ideaMeta(recipe: SuggestedRecipe): string {
  return [
    recipe.minutes !== null && `${recipe.minutes} min`,
    recipe.servings !== null && `serves ${recipe.servings}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/**
 * Recipes (task 29, Req 10, design §4.3): real recipes from cooking sites that
 * use what's in the kitchen, soonest-expiring first. Opening the screen only
 * looks in the household's cache; a miss lists the food to search with and
 * waits for Search, since every search costs money. Ideas and Saved tabs,
 * and "Cooked it" to take the food used out of the inventory.
 */
export function RecipesScreen({ remote, online, onAddFood, onNotice }: Props) {
  const repo = useRepository();
  const { items, soonDays } = useInventory();
  const addedBy = useAddedBy();
  const [tab, setTab] = useState<Tab>('ideas');
  const [diet, setDiet] = useState<Diet[] | null>(null);
  const [saved, setSaved] = useState<SavedRecipe[] | null>(null);
  const [cooking, setCooking] = useState<SuggestedRecipe | null>(null);
  const tabsId = useId();
  useRecipeSearchVersion();

  // The diet in Settings is the only filter (Req 10.4).
  useEffect(
    () =>
      repo.watch(
        () => repo.settings.get(),
        (settings) => setDiet(DIETS.filter((d) => settings.dietary.includes(d))),
      ),
    [repo],
  );
  useEffect(() => repo.watch(() => repo.recipes.list(), setSaved), [repo]);

  const today = toLocalIsoDate();
  const excluded = excludedIds();
  const all = useMemo(
    () => (items ? toCompactInventory(items, today, soonDays) : null),
    [items, today, soonDays],
  );
  const request = useMemo(() => {
    if (!all || !diet) return null;
    const included = all.filter((i) => !excluded.has(i.id));
    const filters: RecipeFilters = { diet };
    return { items: included, filters, key: searchKey(included, filters) };
  }, [all, excluded, diet]);
  const included = request?.items ?? null;
  const state: SearchState = request ? stateFor(request.key) : { phase: 'idle' };

  // Req 10.1: opening Recipes only asks the cache, which costs nothing. A
  // snapshot that already has an answer, a miss or a search going is left alone.
  useEffect(() => {
    if (!remote || !online || !request || request.items.length === 0) return;
    void check(remote, request.key, request.items, request.filters);
  }, [remote, online, request]);

  const savedCount = saved?.length ?? 0;
  const shownTab: Tab = savedCount === 0 ? 'ideas' : tab;

  function runSearch(refresh = false) {
    if (!remote || !request || request.items.length === 0) return;
    void search(remote, request.key, request.items, request.filters, { refresh });
  }

  function retry() {
    if (!remote || !request) return;
    if (state.phase === 'failed' && state.during === 'search') runSearch();
    else void check(remote, request.key, request.items, request.filters, { force: true });
  }

  function toggleListed(id: string, out: boolean) {
    if (all && diet) {
      const next = new Set(excluded);
      if (out) next.add(id);
      else next.delete(id);
      markMiss(
        searchKey(
          all.filter((i) => !next.has(i.id)),
          { diet },
        ),
      );
    }
    setExcluded(id, out);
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
    setCooking(null);
    onNotice(`${changes.length} ${changes.length === 1 ? 'item' : 'items'} updated`);
  }

  const savedTitles = new Set((saved ?? []).map((r) => r.title.toLowerCase()));

  function savedMeta(recipe: SavedRecipe): string {
    const by = recipe.created_by ? addedBy(recipe) : null;
    const when = shortDate(recipe.created_at);
    return [
      recipe.minutes !== undefined && `${recipe.minutes} min`,
      by ? `saved by ${by.who}, ${when}` : `saved ${when}`,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function failureCard(reason: SearchFailure, canRetry = true): ReactNode {
    const words = FAILURES[reason];
    return (
      <section className="recipes-message" aria-labelledby={`${tabsId}-message`}>
        <span className="recipes-message-icon">
          {reason === 'offline' ? <WifiOffIcon size={24} /> : <WarningIcon />}
        </span>
        <h2 id={`${tabsId}-message`}>{words.title}</h2>
        <p>{words.text}</p>
        <div className="recipes-message-actions">
          {canRetry && reason !== 'signed_out' && (
            <Button block onClick={retry}>
              Try again
            </Button>
          )}
          {savedCount > 0 && (
            <Button variant="secondary" block onClick={() => setTab('saved')}>
              See saved recipes
            </Button>
          )}
        </div>
      </section>
    );
  }

  function ideas(): ReactNode {
    if (!remote) {
      return (
        <section className="recipes-message">
          <h2>Recipes aren’t set up</h2>
          <p>Recipe ideas need the online service, which this build doesn’t have.</p>
        </section>
      );
    }
    if (!all || !included) return <RecipeCardSkeletons count={3} />;
    if (all.length === 0) {
      return (
        <section className="recipes-empty" aria-labelledby={`${tabsId}-empty`}>
          <PotIcon />
          <div>
            <h2 id={`${tabsId}-empty`}>What’s cooking?</h2>
            <p>Add food items to look for recipes using ingredients you already have at home.</p>
          </div>
          <Button block onClick={onAddFood}>
            <BarcodeIcon />
            Add food
          </Button>
        </section>
      );
    }
    const ordered = orderForSearch(all, focusedIds());
    if (state.phase === 'done') {
      const expiring = ordered.filter((i) => i.expiring);
      return (
        <>
          {expiring.length > 0 && (
            <div className="use-first">
              <span className="use-first-title" id={`${tabsId}-first`}>
                Using these up first · tap one to leave it out
              </span>
              <div className="use-first-chips" role="group" aria-labelledby={`${tabsId}-first`}>
                {expiring.map((item) => {
                  const on = !excluded.has(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="use-first-chip"
                      aria-pressed={on}
                      onClick={() => setExcluded(item.id, on)}
                    >
                      {on && <CheckIcon size={14} />}
                      {item.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <ul className="recipe-list" aria-label="Recipe ideas">
            {state.recipes.map((recipe) => (
              <RecipeCard
                key={recipe.id}
                recipe={recipe}
                meta={ideaMeta(recipe)}
                summary={recipe.summary}
                saved={savedTitles.has(recipe.title.toLowerCase())}
                onToggleSave={() => void toggleSave(recipe)}
                onCooked={() => setCooking(recipe)}
              />
            ))}
          </ul>
          <Button variant="secondary" block disabled={!online} onClick={() => runSearch(true)}>
            Find other recipes
          </Button>
          <p className="recipe-note">
            Found online on cooking sites to match your food. Each one links to its source for the
            method; check the original for allergens.
          </p>
        </>
      );
    }
    if (state.phase === 'searching') {
      return <RecipesLoading items={included} startedAt={state.startedAt} />;
    }
    if (!online) return failureCard('offline');
    if (state.phase === 'failed') return failureCard(state.reason);
    if (state.phase === 'miss' || included.length === 0) {
      return (
        <SearchWith
          items={ordered}
          excluded={excluded}
          changed={hasSearchedBefore()}
          onToggle={toggleListed}
          onSearch={() => runSearch()}
        />
      );
    }
    return <RecipeCardSkeletons count={3} />;
  }

  function savedPanel(): ReactNode {
    return (
      <ul className="recipe-list" aria-label="Saved recipes">
        {(saved ?? []).map((recipe) => {
          const asIdea = savedAsSuggestion(recipe, all ?? []);
          return (
            <RecipeCard
              key={recipe.id}
              recipe={asIdea}
              meta={savedMeta(recipe)}
              saved
              onToggleSave={() => void repo.recipes.remove(recipe.id)}
              onCooked={() => setCooking(asIdea)}
            />
          );
        })}
      </ul>
    );
  }

  return (
    <div className="recipes">
      <SegmentedControl
        label="Recipes"
        idPrefix={`${tabsId}-`}
        segments={[
          { id: 'ideas', label: 'Ideas' },
          {
            id: 'saved',
            label: savedCount > 0 ? `Saved (${savedCount})` : 'Saved',
            disabled: savedCount === 0,
          },
        ]}
        selected={shownTab}
        onSelect={(t) => setTab(t as Tab)}
      />
      <section
        role="tabpanel"
        className="recipes-panel"
        id={`${tabsId}-panel-${shownTab}`}
        aria-labelledby={`${tabsId}-tab-${shownTab}`}
      >
        {shownTab === 'saved' ? savedPanel() : ideas()}
      </section>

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
