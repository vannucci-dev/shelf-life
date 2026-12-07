import type { NewSavedRecipe } from '../db';
import type { SuggestedRecipe } from './remote';

/** The favourite to store for a suggestion (Req 10.7). The method stays on the source page. */
export function toSavedRecipe(recipe: SuggestedRecipe): NewSavedRecipe {
  const saved: NewSavedRecipe = {
    title: recipe.title,
    ingredients: recipe.ingredients.map((i) =>
      i.quantity ? { name: i.name, quantity: i.quantity } : { name: i.name },
    ),
    steps: [],
    tags: recipe.tags,
    source: 'url',
    source_url: recipe.source_url,
  };
  if (recipe.minutes !== null) saved.minutes = recipe.minutes;
  return saved;
}
