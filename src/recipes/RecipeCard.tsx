import type { SavedRecipe } from '../domain';
import type { SuggestedIngredient, SuggestedRecipe } from './remote';

const STATUS_LABELS: Record<SuggestedIngredient['status'], string> = {
  have: 'You have this',
  staple: 'Staple',
  missing: 'Missing',
};

function SourceLink({ url, name }: { url: string; name: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="recipe-source">
      {name}
    </a>
  );
}

/** "jamieoliver.com" for a URL with no stored site name, e.g. an older saved recipe. */
function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'the source';
  }
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

interface SuggestedProps {
  recipe: SuggestedRecipe;
  saved: boolean;
  onToggleSave: () => void;
  onCooked: () => void;
}

/** One recipe idea: its source, what the user has, what's missing and what's expiring (Req 10.3). */
export function SuggestedRecipeCard({ recipe, saved, onToggleSave, onCooked }: SuggestedProps) {
  const have = recipe.ingredients.filter((i) => i.status !== 'missing').length;
  const headingId = `recipe-${recipe.id.replace(/[^a-z0-9]+/gi, '-')}`;
  return (
    <li className="recipe-card" aria-labelledby={headingId}>
      <div className="recipe-head">
        <h3 id={headingId}>{recipe.title}</h3>
        <button
          type="button"
          className="chip"
          aria-pressed={saved}
          aria-label={saved ? `Remove ${recipe.title} from saved` : `Save ${recipe.title}`}
          onClick={onToggleSave}
        >
          {saved ? '★ Saved' : '☆ Save'}
        </button>
      </div>
      <p className="recipe-meta muted">
        <SourceLink url={recipe.source_url} name={recipe.source_name} />
        {recipe.minutes !== null && <> · {recipe.minutes} min</>}
        {recipe.servings !== null && <> · Serves {recipe.servings}</>}
      </p>
      {recipe.summary && <p className="recipe-summary">{recipe.summary}</p>}
      <p className="recipe-match">
        {recipe.uses_expiring_count > 0 && (
          <span className="badge badge-expiring_soon">
            Uses {plural(recipe.uses_expiring_count, 'expiring item')}
          </span>
        )}
        <span className="badge badge-neutral">
          You have {have} of {recipe.ingredients.length}
        </span>
      </p>
      {recipe.missing.length > 0 && (
        <p className="recipe-missing">
          <strong>Missing:</strong> {recipe.missing.join(', ')}
        </p>
      )}
      <details className="recipe-details">
        <summary>Ingredients ({recipe.ingredients.length})</summary>
        <ul className="recipe-ingredients">
          {recipe.ingredients.map((ing, index) => (
            <li key={index} className={`ingredient ingredient-${ing.status}`}>
              <span>
                {ing.quantity && <span className="muted">{ing.quantity} </span>}
                {ing.name}
              </span>
              <span className="ingredient-tags">
                {ing.expiring && <span className="badge badge-expiring_soon">Use soon</span>}
                <span className={`badge badge-${ing.status}`}>{STATUS_LABELS[ing.status]}</span>
              </span>
            </li>
          ))}
        </ul>
      </details>
      <a
        className="button secondary recipe-open"
        href={recipe.source_url}
        target="_blank"
        rel="noopener noreferrer"
      >
        Method on {recipe.source_name} ↗
      </a>
      <button
        type="button"
        className="button secondary recipe-cooked"
        aria-label={`Cooked ${recipe.title}`}
        onClick={onCooked}
      >
        Cooked it
      </button>
    </li>
  );
}

interface SavedProps {
  recipe: SavedRecipe;
  onRemove: () => void;
}

/** A favourite (Req 10.7), linking back to where it came from. */
export function SavedRecipeCard({ recipe, onRemove }: SavedProps) {
  const headingId = `saved-${recipe.id}`;
  const site = recipe.source_url ? siteName(recipe.source_url) : null;
  return (
    <li className="recipe-card" aria-labelledby={headingId}>
      <div className="recipe-head">
        <h3 id={headingId}>{recipe.title}</h3>
        <button
          type="button"
          className="chip"
          aria-label={`Remove ${recipe.title} from saved`}
          onClick={onRemove}
        >
          Remove
        </button>
      </div>
      <p className="recipe-meta muted">
        {recipe.source_url && site ? (
          <SourceLink url={recipe.source_url} name={site} />
        ) : (
          <span className="badge badge-ai">AI-generated</span>
        )}
        {recipe.minutes !== undefined && <> · {recipe.minutes} min</>}
      </p>
      {recipe.ingredients.length > 0 && (
        <details className="recipe-details">
          <summary>Ingredients ({recipe.ingredients.length})</summary>
          <ul className="recipe-ingredients">
            {recipe.ingredients.map((ing, index) => (
              <li key={index} className="ingredient">
                <span>
                  {ing.quantity && <span className="muted">{ing.quantity} </span>}
                  {ing.name}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {recipe.steps.length > 0 && (
        <details className="recipe-details">
          <summary>Method</summary>
          <ol>
            {recipe.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </details>
      )}
      {recipe.source_url && (
        <a
          className="button secondary recipe-open"
          href={recipe.source_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open recipe on {site} ↗
        </a>
      )}
    </li>
  );
}
