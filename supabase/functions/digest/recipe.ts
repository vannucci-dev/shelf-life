// The recipe idea in the daily digest (task 17, Req 10.8, design §4.4). Pure,
// so it is tested directly. It only ever reuses a recipe that the recipes
// function found online and cached (ADR-0006): nothing is written here.

/** A cached recipe, as the recipes function stored it in recipe_suggestions. */
export interface DigestRecipe {
  title: string;
  source_name: string;
  source_url: string;
}

/** One recipe_suggestions row for a user. Rows come newest first. */
export interface CachedSuggestions {
  recipes: unknown;
  created_at: string;
}

interface Candidate extends DigestRecipe {
  uses_items: string[];
}

function asCandidate(value: unknown): Candidate | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (
    typeof r.title !== 'string' ||
    !r.title.trim() ||
    typeof r.source_name !== 'string' ||
    typeof r.source_url !== 'string' ||
    !r.source_url.startsWith('https://') ||
    !Array.isArray(r.uses_items)
  ) {
    return null;
  }
  return {
    title: r.title.trim(),
    source_name: r.source_name.trim(),
    source_url: r.source_url,
    uses_items: r.uses_items.filter((id): id is string => typeof id === 'string'),
  };
}

/**
 * The recipe to suggest with today's items: from the newest cached answer
 * that has one, the recipe using the most of those items (ties keep the
 * cached ranking). `null` when no cached recipe uses any of them. A recipe
 * that uses an expired item is never suggested (Req 10.10), even if the
 * cache was written before the item expired.
 */
export function pickDigestRecipe(
  rows: readonly CachedSuggestions[],
  itemIds: readonly string[],
  expiredIds: readonly string[] = [],
): DigestRecipe | null {
  const expired = new Set(expiredIds);
  const wanted = new Set(itemIds.filter((id) => !expired.has(id)));
  if (wanted.size === 0) return null;
  for (const row of rows) {
    if (!Array.isArray(row.recipes)) continue;
    let best: Candidate | null = null;
    let bestOverlap = 0;
    for (const raw of row.recipes) {
      const recipe = asCandidate(raw);
      if (!recipe || recipe.uses_items.some((id) => expired.has(id))) continue;
      const overlap = new Set(recipe.uses_items.filter((id) => wanted.has(id))).size;
      if (overlap > bestOverlap) {
        best = recipe;
        bestOverlap = overlap;
      }
    }
    if (best) {
      return { title: best.title, source_name: best.source_name, source_url: best.source_url };
    }
  }
  return null;
}
