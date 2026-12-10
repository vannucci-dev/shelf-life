import { useId, useState } from 'react';
import { BookmarkIcon, CheckIcon, ChevronDownIcon, OpenIcon } from '../ui';
import { capitalise, matchPill } from './recipeText';
import type { SuggestedIngredient, SuggestedRecipe } from './remote';

/* One recipe card for Ideas and Saved (Recipes and RecipesSaved boards, task 29). */

function Group({
  title,
  list,
  kind,
}: {
  title: string;
  list: SuggestedIngredient[];
  kind: SuggestedIngredient['status'] | 'short';
}) {
  if (list.length === 0) return null;
  return (
    <div className="ingredient-group">
      <span className="ingredient-group-title">
        {title} · {list.length}
      </span>
      <ul className={`ingredient-chips chips-${kind}`} aria-label={title}>
        {list.map((ing, index) => (
          <li key={index} className={ing.expiring ? 'ingredient-chip soon' : 'ingredient-chip'}>
            {kind === 'have' && <CheckIcon size={13} />}
            {capitalise(ing.name)}
            {ing.quantity && <span className="ingredient-qty"> {ing.quantity}</span>}
            {kind === 'short' && ing.have_text && (
              <span className="ingredient-qty">, you have {ing.have_text}</span>
            )}
            {ing.expiring && <span className="visually-hidden"> (use soon)</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Props {
  recipe: SuggestedRecipe;
  /** "35 min · serves 4", or "35 min · saved by Alex, 3 Dec". */
  meta: string;
  saved: boolean;
  onToggleSave: () => void;
  onCooked: () => void;
  /** Shown above the ingredients when the card is open. */
  summary?: string;
}

export function RecipeCard({ recipe, meta, saved, onToggleSave, onCooked, summary }: Props) {
  const [open, setOpen] = useState(false);
  const headingId = useId();
  const panelId = useId();
  const pill = matchPill(recipe);
  const byStatus = (status: SuggestedIngredient['status']) =>
    recipe.ingredients.filter((i) => i.status === status && !i.short);
  const short = recipe.ingredients.filter((i) => i.short);

  return (
    <li className="recipe-card" aria-labelledby={headingId}>
      <div className="recipe-head">
        <span className="recipe-titles">
          <h3 id={headingId}>{recipe.title}</h3>
          {meta && <span className="recipe-meta">{meta}</span>}
        </span>
        <button
          type="button"
          className="recipe-save"
          aria-pressed={saved}
          aria-label={saved ? `Remove ${recipe.title} from saved` : `Save ${recipe.title}`}
          onClick={onToggleSave}
        >
          <BookmarkIcon filled={saved} />
        </button>
      </div>

      {recipe.ingredients.length > 0 && (
        <button
          type="button"
          className="recipe-expand"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
        >
          Ingredients{open ? '' : ` (${recipe.ingredients.length})`}
          <span className={open ? 'chevron open' : 'chevron'}>
            <ChevronDownIcon />
          </span>
        </button>
      )}
      {open && (
        <div className="recipe-panel" id={panelId}>
          {summary && <p className="recipe-summary">{summary}</p>}
          <Group title="You have" list={byStatus('have')} kind="have" />
          <Group title="Not enough" list={short} kind="short" />
          <Group title="Staples" list={byStatus('staple')} kind="staple" />
          <Group title="Missing" list={byStatus('missing')} kind="missing" />
          {recipe.uses_items.length > 0 && (
            <button
              type="button"
              className="button secondary block"
              aria-label={`Cooked ${recipe.title}`}
              onClick={onCooked}
            >
              Cooked it
            </button>
          )}
        </div>
      )}

      <div className="recipe-foot">
        <span className={pill.good ? 'recipe-pill good' : 'recipe-pill'}>{pill.text}</span>
        {recipe.source_url && (
          <a
            className="recipe-open"
            href={recipe.source_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open on {recipe.source_name}
            <OpenIcon />
          </a>
        )}
      </div>
    </li>
  );
}

/** Two grey cards for the loader (RecipesLoading board). */
export function RecipeCardSkeletons({ count = 2 }: { count?: number }) {
  return (
    <div className="recipe-list" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="recipe-card recipe-skeleton">
          <span className="sk sk-title" />
          <span className="sk sk-meta" />
          <span className="sk sk-rule" />
          <span className="sk-foot">
            <span className="sk sk-pill" />
            <span className="sk sk-link" />
          </span>
        </div>
      ))}
    </div>
  );
}
