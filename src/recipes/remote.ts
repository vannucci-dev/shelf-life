import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getSupabaseClient } from '../supabase/client';
import type { CompactItem } from './compactInventory';

/**
 * Our `POST /recipes` edge function (task 16, design §4.3), behind a small
 * interface so the screen can be tested without a server.
 */

export const DIETS = ['vegetarian', 'vegan', 'gluten_free', 'dairy_free', 'nut_free'] as const;
export type Diet = (typeof DIETS)[number];

/** The diet comes from Settings (Req 10.4). There is no time filter for now. */
export interface RecipeFilters {
  diet: Diet[];
}

export type IngredientStatus = 'have' | 'staple' | 'missing';

export interface SuggestedIngredient {
  name: string;
  quantity: string | null;
  item_id: string | null;
  status: IngredientStatus;
  expiring: boolean;
  /** The recipe needs more of the item than there is (6 peppers, 1 in the fridge). */
  short?: boolean;
  /** How much of the item there is, such as "1" or "250 g". */
  have_text?: string | null;
}

/** A published recipe found online (ADR-0006). The method stays on the source page. */
export interface SuggestedRecipe {
  id: string;
  title: string;
  source_url: string;
  source_name: string;
  summary: string;
  minutes: number | null;
  servings: number | null;
  tags: string[];
  ingredients: SuggestedIngredient[];
  uses_items: string[];
  missing: string[];
  expiring_items: string[];
  uses_expiring_count: number;
  source: 'url';
}

export type RecipesFailure =
  'signed_out' | 'offline' | 'rate_limited' | 'unusable' | 'timeout' | 'error';

export type RecipesResult =
  { status: 'ok'; recipes: SuggestedRecipe[]; cached: boolean } | { status: RecipesFailure };

/** A cache-only lookup: the household's cached answer for this inventory, or a miss. */
export type LookupResult =
  { status: 'hit'; recipes: SuggestedRecipe[] } | { status: 'miss' } | { status: RecipesFailure };

export interface RecipesRemote {
  /** Never calls Claude, so it costs nothing (design §4.3 step 1). */
  lookup(items: readonly CompactItem[], filters: RecipeFilters): Promise<LookupResult>;
  suggest(
    items: readonly CompactItem[],
    filters: RecipeFilters,
    options?: { refresh?: boolean },
  ): Promise<RecipesResult>;
}

// The server already checks the model's answer; this checks the wire format, so
// a deploy mismatch fails cleanly instead of crashing the screen.
const nullableString = z.string().nullable().catch(null);
const ingredientSchema = z.object({
  name: z.string().min(1),
  quantity: nullableString,
  item_id: nullableString,
  status: z.enum(['have', 'staple', 'missing']).catch('missing'),
  expiring: z.boolean().catch(false),
  short: z.boolean().catch(false),
  have_text: nullableString,
});
const recipeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  source_url: z.url({ protocol: /^https?$/ }),
  source_name: z.string().min(1),
  summary: z.string().catch(''),
  minutes: z.number().int().positive().nullable().catch(null),
  servings: z.number().int().positive().nullable().catch(null),
  tags: z.array(z.string()).catch([]),
  ingredients: z.array(ingredientSchema),
  uses_items: z.array(z.string()).catch([]),
  missing: z.array(z.string()).catch([]),
  expiring_items: z.array(z.string()).catch([]),
  uses_expiring_count: z.number().int().nonnegative().catch(0),
  source: z.literal('url').catch('url'),
});
const responseSchema = z.object({
  recipes: z.array(recipeSchema),
  cached: z.boolean().catch(false),
});
const lookupSchema = z.object({ recipes: z.array(recipeSchema).nullable() });

/** Longer than the server's own model budget, so its 504 normally arrives first. */
const CLIENT_TIMEOUT_MS = 75_000;

function failureFor(status: number | undefined): RecipesFailure {
  switch (status) {
    case 401:
      return 'signed_out';
    case 422:
      return 'unusable';
    case 429:
      return 'rate_limited';
    case 504:
      return 'timeout';
    default:
      return 'error';
  }
}

type Call = { ok: true; data: unknown } | { ok: false; status: RecipesFailure };

export function createSupabaseRecipesRemote(client: SupabaseClient): RecipesRemote {
  async function call(body: Record<string, unknown>): Promise<Call> {
    if (!navigator.onLine) return { ok: false, status: 'offline' };
    const { data: session } = await client.auth.getSession();
    if (!session.session) return { ok: false, status: 'signed_out' };
    try {
      const { data, error } = await client.functions.invoke<unknown>('recipes', {
        method: 'POST',
        body,
        timeout: CLIENT_TIMEOUT_MS,
      });
      if (error) {
        const status = (error as { context?: { status?: number } }).context?.status;
        if (status === undefined && error.name === 'FunctionsFetchError') {
          return { ok: false, status: navigator.onLine ? 'timeout' : 'offline' };
        }
        return { ok: false, status: failureFor(status) };
      }
      return { ok: true, data };
    } catch (e) {
      console.error('recipes failed', e);
      return { ok: false, status: 'error' };
    }
  }

  return {
    async lookup(items, filters) {
      const result = await call({ items, filters, cache_only: true });
      if (!result.ok) return { status: result.status };
      const parsed = lookupSchema.safeParse(result.data);
      if (!parsed.success) return { status: 'error' };
      return parsed.data.recipes
        ? { status: 'hit', recipes: parsed.data.recipes }
        : { status: 'miss' };
    },
    async suggest(items, filters, options = {}) {
      const result = await call({ items, filters, refresh: options.refresh ?? false });
      if (!result.ok) return { status: result.status };
      const parsed = responseSchema.safeParse(result.data);
      return parsed.success
        ? { status: 'ok', recipes: parsed.data.recipes, cached: parsed.data.cached }
        : { status: 'error' };
    },
  };
}

let remote: RecipesRemote | null | undefined;

/** The app-wide recipes remote, or `null` when this build has no Supabase settings. */
export function getRecipesRemote(): RecipesRemote | null {
  if (remote !== undefined) return remote;
  const client = getSupabaseClient();
  remote = client ? createSupabaseRecipesRemote(client) : null;
  return remote;
}
