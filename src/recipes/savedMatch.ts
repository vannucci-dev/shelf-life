import type { SavedRecipe } from '../domain';
import type { CompactItem } from './compactInventory';
import type { SuggestedIngredient, SuggestedRecipe } from './remote';

/**
 * Saved recipes keep only ingredient names (Req 10.7), so "You have 5 of 7"
 * and "Cooked it" on the Saved tab match those names against today's
 * inventory on the device. Expired items are not in the compact inventory,
 * so they never count as "have".
 */

/** The same staples the server treats as always available (Req 10.5). */
const STAPLES = new Set([
  'salt',
  'sea salt',
  'pepper',
  'black pepper',
  'salt and pepper',
  'water',
  'oil',
  'olive oil',
  'vegetable oil',
  'sunflower oil',
  'rapeseed oil',
  'cooking oil',
]);

function words(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

export function isStaple(name: string): boolean {
  const key = words(name).join(' ');
  return (
    STAPLES.has(name.toLowerCase().trim()) ||
    STAPLES.has(key) ||
    STAPLES.has(key.replace(/^(pinch of|splash of|drizzle of|some|extra virgin) /, ''))
  );
}

/** True when every word of one name is in the other: "spinach" ~ "Baby spinach". */
function sameFood(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.every((w) => long.includes(w));
}

/** The inventory item an ingredient name refers to, soonest-expiring first. */
function findItem(name: string, items: readonly CompactItem[]): CompactItem | undefined {
  const target = words(name);
  return [...items]
    .sort((a, b) => (a.days_left ?? Infinity) - (b.days_left ?? Infinity))
    .find((item) => sameFood(words(item.name), target));
}

/**
 * A saved recipe shaped like a suggestion, with each ingredient matched to
 * today's inventory, so the same card and "Cooked it" sheet work for both.
 */
export function savedAsSuggestion(
  recipe: SavedRecipe,
  items: readonly CompactItem[],
): SuggestedRecipe {
  const ingredients: SuggestedIngredient[] = recipe.ingredients.map((ing) => {
    const item = findItem(ing.name, items);
    if (item) {
      return {
        name: ing.name,
        quantity: ing.quantity ?? null,
        item_id: item.id,
        status: 'have',
        expiring: item.expiring,
      };
    }
    return {
      name: ing.name,
      quantity: ing.quantity ?? null,
      item_id: null,
      status: isStaple(ing.name) ? 'staple' : 'missing',
      expiring: false,
    };
  });
  const uses = [...new Set(ingredients.flatMap((i) => (i.item_id ? [i.item_id] : [])))];
  const expiring = [
    ...new Set(ingredients.flatMap((i) => (i.item_id && i.expiring ? [i.item_id] : []))),
  ];
  let site = 'the source';
  try {
    if (recipe.source_url) site = new URL(recipe.source_url).hostname.replace(/^www\./, '');
  } catch {
    // Keep the generic name.
  }
  return {
    id: recipe.id,
    title: recipe.title,
    source_url: recipe.source_url ?? '',
    source_name: site,
    summary: '',
    minutes: recipe.minutes ?? null,
    servings: null,
    tags: recipe.tags,
    ingredients,
    uses_items: uses,
    missing: ingredients.filter((i) => i.status === 'missing').map((i) => i.name),
    expiring_items: expiring,
    uses_expiring_count: expiring.length,
    source: 'url',
  };
}
