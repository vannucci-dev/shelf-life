/**
 * Recipe suggestions from real recipes online (task 16, Req 10.1–10.5, 10.9,
 * design §4.3, ADR-0006). Pure logic with the model call injected, so it runs
 * under Vitest as well as in the Deno edge runtime.
 *
 * The app sends a compact inventory and the filters. Claude searches a list of
 * trusted recipe sites, reads the recipe pages, and reports five recipes with
 * their source URL and ingredient list, naming the inventory items each one
 * uses by a short reference ("i3"), which we map back to item ids.
 *
 * Nothing is invented: a recipe is kept only if its URL is on one of the
 * allowed sites and actually came back from a search or a page fetch in that
 * same call. We don't copy the method; the app links to the source for it.
 * We then work out what the user has, what is missing and what is close to
 * expiry ourselves, and rank the recipes deterministically: expiring items
 * used first, then fewest missing ingredients, then cooking time.
 */
import { z } from 'zod';

export const LOCATIONS = ['fridge', 'freezer', 'pantry', 'spice_rack'] as const;
export const DIETS = ['vegetarian', 'vegan', 'gluten_free', 'dairy_free', 'nut_free'] as const;
export type Diet = (typeof DIETS)[number];

/** How many recipes we ask for. */
export const RECIPE_COUNT = 5;
/** Enough for a well-stocked kitchen; more would only make the prompt slower and dearer. */
export const MAX_ITEMS = 300;

/**
 * Recipe sites Claude may search and read, with the name shown in the app.
 * Mostly free to read, with clear ingredient lists, leaning British. Sites
 * that block Anthropic's crawler can't be listed: the API refuses the whole
 * request (BBC Good Food, BBC Food, The Guardian, Allrecipes, Serious Eats and
 * Simply Recipes did on 2026-12-07). The caller also drops any newly blocked
 * site by itself and retries, see claude.ts.
 */
export const RECIPE_SITES: Readonly<Record<string, string>> = {
  'jamieoliver.com': 'Jamie Oliver',
  'olivemagazine.com': 'olive',
  'deliciousmagazine.co.uk': 'delicious.',
  'nigella.com': 'Nigella',
  'greatbritishchefs.com': 'Great British Chefs',
  'thehappyfoodie.co.uk': 'The Happy Foodie',
  'lovefoodhatewaste.com': 'Love Food Hate Waste',
  'sainsburysmagazine.co.uk': 'Sainsbury’s Magazine',
  'realfood.tesco.com': 'Tesco Real Food',
  'waitrose.com': 'Waitrose',
  'recipetineats.com': 'RecipeTin Eats',
  'budgetbytes.com': 'Budget Bytes',
  'loveandlemons.com': 'Love and Lemons',
  'cookieandkate.com': 'Cookie and Kate',
  'minimalistbaker.com': 'Minimalist Baker',
};

export const ALLOWED_DOMAINS = Object.keys(RECIPE_SITES);

/** The allowed site a URL belongs to, or null. Subdomains count (www., food.). */
export function siteFor(url: string): string | null {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    host = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  const domain = ALLOWED_DOMAINS.find((d) => host === d || host.endsWith(`.${d}`));
  return domain ?? null;
}

/** For comparing URLs: https, no www., no query, fragment or trailing slash. */
export function normaliseUrl(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${host}${path}`;
  } catch {
    return null;
  }
}

/**
 * Always treated as available (Req 10.5, design §4.3). Compared after
 * lower-casing and trimming, so "Olive oil" matches.
 */
export const STAPLES: readonly string[] = [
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
];

const staples = new Set(STAPLES);

export function isStaple(name: string): boolean {
  const key = name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (
    staples.has(key) ||
    staples.has(key.replace(/^(a pinch of|a splash of|a drizzle of|some|extra virgin) /, ''))
  );
}

// ---------------------------------------------------------------------------
// Request body
// ---------------------------------------------------------------------------

export interface InventoryItem {
  id: string;
  name: string;
  category: string | null;
  location: (typeof LOCATIONS)[number];
  quantity: number | null;
  unit: string | null;
  /** Days until the effective expiry; negative when past a best-before date. Null when undated. */
  days_left: number | null;
  /** Expiring soon (or past best before) by the user's own setting. */
  expiring: boolean;
  opened: boolean;
}

export interface Filters {
  max_minutes: number | null;
  diet: Diet[];
  only_have: boolean;
}

export interface RecipesInput {
  items: InventoryItem[];
  filters: Filters;
  /** Skip the cache and look for other recipes. */
  refresh: boolean;
}

export type ParsedRequest =
  | {
      ok: true;
      input: RecipesInput;
      /** Only answer from the cache, never call the model (design §4.3 step 1). */
      cacheOnly: boolean;
    }
  | { ok: false; error: string };

const shortText = (max: number) =>
  z
    .string()
    .transform((s) => s.replace(/\s+/g, ' ').trim().slice(0, max))
    .pipe(z.string().min(1));

const itemSchema = z.object({
  id: z.string().min(1).max(64),
  name: shortText(80),
  category: z
    .string()
    .max(40)
    .nullish()
    .transform((v) => v || null),
  location: z.enum(LOCATIONS),
  quantity: z
    .number()
    .finite()
    .nonnegative()
    .nullish()
    .transform((v) => v ?? null),
  unit: z
    .string()
    .max(12)
    .nullish()
    .transform((v) => v?.trim() || null),
  days_left: z
    .number()
    .int()
    .min(-3650)
    .max(36500)
    .nullish()
    .transform((v) => v ?? null),
  expiring: z.boolean().default(false),
  opened: z.boolean().default(false),
});

const requestSchema = z.object({
  items: z.array(itemSchema).max(MAX_ITEMS),
  filters: z
    .object({
      max_minutes: z
        .number()
        .int()
        .min(5)
        .max(600)
        .nullish()
        .transform((v) => v ?? null),
      diet: z
        .array(z.string())
        .default([])
        .transform((list) => DIETS.filter((d) => list.includes(d))),
      only_have: z.boolean().default(false),
    })
    .default({ max_minutes: null, diet: [], only_have: false }),
  refresh: z.boolean().default(false),
  cache_only: z.boolean().default(false),
});

export function parseRequest(body: unknown): ParsedRequest {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: 'Send { items, filters }' };
  const { items, filters, refresh, cache_only } = parsed.data;
  if (items.length === 0) return { ok: false, error: 'The inventory is empty' };
  const unique = new Map(items.map((item) => [item.id, item]));
  return {
    ok: true,
    input: { items: [...unique.values()], filters, refresh },
    cacheOnly: cache_only && !refresh,
  };
}

/** Bump when the prompt or the answer's shape changes, so cached answers are not reused. */
export const PROMPT_VERSION = 2;

/**
 * A stable key for the inventory snapshot and filters (cache per snapshot).
 * It uses what's in the kitchen and which items are expiring, not the exact
 * days left, so the same kitchen on the next day reuses the answer. Item
 * order doesn't matter.
 */
export async function cacheKey(input: RecipesInput): Promise<string> {
  const items = [...input.items]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((i) => [i.id, i.name, i.location, i.expiring, i.opened]);
  const filters = [
    input.filters.max_minutes,
    [...input.filters.diet].sort(),
    input.filters.only_have,
  ];
  const bytes = new TextEncoder().encode(JSON.stringify({ v: PROMPT_VERSION, items, filters }));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Prompt and the answer tool
// ---------------------------------------------------------------------------

export const SUBMIT_TOOL = 'submit_recipes';

export const SYSTEM_PROMPT = `You find real, published recipes for a household inventory app, so the user can cook with what they already have in their fridge, freezer, pantry and spice rack.

Use the web_search tool to find recipes on the allowed recipe sites, and web_fetch to read a recipe page when the search result doesn't show its full ingredient list. Never make up a recipe, a title, a URL or an ingredient: every recipe you report must be a page you found, and its ingredients must come from that page.

Choose recipes by these goals, in order:
1. Use up items marked "expiring" (close to their date, or opened).
2. Need as few ingredients the user doesn't have as possible, and no more of an item than the user has. The quantities in the inventory are what is really there: with 1 pepper, don't pick a recipe built on 6 peppers.
3. Quick and realistic for a home cook.

Rules:
- Salt, pepper, cooking oil and water are always available.
- An inventory item counts only as itself. A different variety, flavour or product is not a match and is not available: coconut yoghurt is not Greek yoghurt, bell peppers are not chillies, cheddar is not feta, plain flour is not self-raising flour. Prefer recipes that call for what the user actually has.
- Respect every dietary requirement strictly. If a maximum time is given, the recipe's total time must not exceed it.
- If "only what I have" is on, every ingredient must be in the inventory or be salt, pepper, oil or water. Optional garnishes may be left out.
- Pick ${RECIPE_COUNT} different recipes: vary the main ingredient and the style.
- Work quickly, the user is waiting: start with two or three searches at once that combine the expiring items, use the ingredient lists the search results already show, and read a page only when its ingredients aren't shown. Don't search again once you have ${RECIPE_COUNT} good recipes.

When you have them, call ${SUBMIT_TOOL} once with the recipes. For each one:
- title: as published. url: the recipe page's URL exactly as found.
- minutes: the total time stated on the page, or your best reading of it; null if the page doesn't say.
- servings: as stated, or null.
- ingredients: the page's ingredient list, each with a short name ("chopped tomatoes"), the quantity as written, number first ("400 g can", "6", "2 tbsp") or null, and "item": the inventory reference (such as "i3") only when that inventory item is the same ingredient, else null. Never invent references, and never point a reference at a different variety or a substitute.
- summary: one sentence in your own words on why it's a good pick now. Don't copy the method.
- tags: up to three lower-case words such as "vegetarian", "one-pot", "pasta".`;

/** The custom tool Claude calls with its answer. Strict, so the input always matches. */
export const SUBMIT_TOOL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['recipes'],
  properties: {
    recipes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'url', 'minutes', 'servings', 'summary', 'tags', 'ingredients'],
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          minutes: { type: ['integer', 'null'] },
          servings: { type: ['integer', 'null'] },
          summary: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          ingredients: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'quantity', 'item'],
              properties: {
                name: { type: 'string' },
                quantity: { type: ['string', 'null'] },
                item: {
                  type: ['string', 'null'],
                  description: 'Inventory reference such as "i3", or null',
                },
              },
            },
          },
        },
      },
    },
  },
} as const;

const DIET_LABELS: Record<Diet, string> = {
  vegetarian: 'vegetarian',
  vegan: 'vegan',
  gluten_free: 'gluten-free',
  dairy_free: 'dairy-free',
  nut_free: 'nut-free',
};

const LOCATION_LABELS: Record<InventoryItem['location'], string> = {
  fridge: 'Fridge',
  freezer: 'Freezer',
  pantry: 'Pantry',
  spice_rack: 'Spice rack',
};

function describeItem(ref: string, item: InventoryItem): string {
  const parts = [`${ref}: ${item.name}`];
  if (item.quantity !== null) parts.push(`${item.quantity}${item.unit ? ` ${item.unit}` : ''}`);
  const notes: string[] = [];
  if (item.expiring) {
    notes.push(
      item.days_left === null
        ? 'expiring'
        : item.days_left < 0
          ? 'expiring, past best before'
          : item.days_left === 0
            ? 'expiring today'
            : `expiring in ${item.days_left} ${item.days_left === 1 ? 'day' : 'days'}`,
    );
  }
  if (item.opened) notes.push('opened');
  return `- ${parts.join(', ')}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}

/** The user turn: the inventory grouped by location, then the filters. */
export function buildUserText(
  items: readonly InventoryItem[],
  filters: Filters,
  refresh = false,
): string {
  const lines: string[] = ['Inventory:'];
  for (const location of LOCATIONS) {
    const here = items
      .map((item, index) => ({ item, ref: `i${index + 1}` }))
      .filter(({ item }) => item.location === location);
    if (here.length === 0) continue;
    lines.push(`${LOCATION_LABELS[location]}:`);
    for (const { item, ref } of here) lines.push(describeItem(ref, item));
  }
  lines.push('', 'Requirements:');
  lines.push(
    filters.diet.length
      ? `- Diet: ${filters.diet.map((d) => DIET_LABELS[d]).join(', ')}.`
      : '- Diet: no restrictions.',
  );
  lines.push(
    filters.max_minutes
      ? `- At most ${filters.max_minutes} minutes in total.`
      : '- Any cooking time.',
  );
  lines.push(
    filters.only_have
      ? '- Only what I have: on.'
      : '- Only what I have: off (a few extra ingredients are fine).',
  );
  if (refresh) lines.push('- The user asked for different ideas: avoid the most obvious picks.');
  lines.push('', `Find ${RECIPE_COUNT} recipes.`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Validating, enriching and ranking the answer
// ---------------------------------------------------------------------------

export type IngredientStatus = 'have' | 'staple' | 'missing';

export interface RecipeIngredient {
  name: string;
  quantity: string | null;
  /** The inventory item it comes from, or null. */
  item_id: string | null;
  status: IngredientStatus;
  /** True when it uses an inventory item that is expiring soon or opened. */
  expiring: boolean;
  /**
   * The recipe needs more of the item than the user has (6 peppers, 1 in the
   * fridge). The name is also listed in `missing`, so it counts as something to buy.
   */
  short: boolean;
  /** How much of the item the user has, such as "1" or "250 g", when known. */
  have_text: string | null;
}

export interface Recipe {
  /** Stable for the same page, so the app can tell whether it is already saved. */
  id: string;
  title: string;
  /** The recipe page (Req 10.9: the source is always shown). */
  source_url: string;
  /** The site's name, such as "Jamie Oliver". */
  source_name: string;
  summary: string;
  minutes: number | null;
  servings: number | null;
  tags: string[];
  ingredients: RecipeIngredient[];
  /** Inventory item ids used (design §4.3). */
  uses_items: string[];
  /** Names of ingredients the user doesn't have; staples are never listed. */
  missing: string[];
  /** Inventory item ids used that are expiring soon or opened. */
  expiring_items: string[];
  uses_expiring_count: number;
  source: 'url';
}

const looseString = z.string().nullable().catch(null);

const rawRecipeSchema = z.object({
  title: z.string(),
  url: z.string(),
  minutes: z.number().nullable().catch(null),
  servings: z.number().nullable().catch(null),
  summary: looseString,
  tags: z.array(z.unknown()).catch([]),
  ingredients: z.array(z.unknown()).catch([]),
});

const rawIngredientSchema = z.object({
  name: z.string(),
  quantity: looseString,
  item: looseString,
});

function clean(text: string | null | undefined, max: number): string | null {
  const trimmed = text?.replace(/\s+/g, ' ').trim().slice(0, max);
  return trimmed || null;
}

/**
 * Checks and enriches the reported recipes. Drops any whose URL is not on an
 * allowed site or was not seen in this call's search and fetch results, maps
 * item references back to ids (ignoring made-up ones), and applies the
 * filters again, because a model can stretch them.
 */
export function normaliseRecipes(
  json: unknown,
  items: readonly InventoryItem[],
  filters: Filters,
  seenUrls: ReadonlySet<string>,
): Recipe[] | null {
  const parsed = z.object({ recipes: z.array(z.unknown()) }).safeParse(json);
  if (!parsed.success) return null;

  const byRef = new Map(items.map((item, index) => [`i${index + 1}`, item]));
  const recipes: Recipe[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.data.recipes) {
    const raw = rawRecipeSchema.safeParse(entry);
    if (!raw.success) continue;
    const title = clean(raw.data.title, 120);
    const url = raw.data.url.trim();
    const key = normaliseUrl(url);
    const site = siteFor(url);
    if (!title || !key || !site || seen.has(key)) continue;
    if (!seenUrls.has(key)) {
      console.warn('recipes: dropped a URL that no search or fetch returned', url);
      continue;
    }

    const ingredients: RecipeIngredient[] = [];
    for (const rawIngredient of raw.data.ingredients) {
      const ing = rawIngredientSchema.safeParse(rawIngredient);
      if (!ing.success) continue;
      const name = clean(ing.data.name, 80);
      if (!name) continue;
      const item = ing.data.item ? byRef.get(ing.data.item.trim()) : undefined;
      const status: IngredientStatus = item ? 'have' : isStaple(name) ? 'staple' : 'missing';
      const quantity = clean(ing.data.quantity, 40);
      ingredients.push({
        name,
        quantity,
        item_id: item?.id ?? null,
        status,
        expiring: !!item && (item.expiring || item.opened),
        short: !!item && needsMoreThanHave(quantity, item),
        have_text: item ? haveText(item) : null,
      });
    }
    if (ingredients.length === 0) continue;

    const usesItems = [...new Set(ingredients.flatMap((i) => (i.item_id ? [i.item_id] : [])))];
    if (usesItems.length === 0) continue; // Req 10.1: suggestions use the inventory.
    const expiringItems = [
      ...new Set(ingredients.flatMap((i) => (i.item_id && i.expiring ? [i.item_id] : []))),
    ];
    // Not having enough of something means buying more, like a missing ingredient.
    const missing = ingredients.filter((i) => i.status === 'missing' || i.short).map((i) => i.name);

    const minutes =
      raw.data.minutes !== null && Number.isFinite(raw.data.minutes) && raw.data.minutes > 0
        ? Math.min(Math.round(raw.data.minutes), 7 * 24 * 60)
        : null;
    if (filters.max_minutes !== null && minutes !== null && minutes > filters.max_minutes) continue;
    if (filters.only_have && missing.length > 0) continue;

    const servings =
      raw.data.servings !== null && Number.isInteger(raw.data.servings) && raw.data.servings > 0
        ? Math.min(raw.data.servings, 50)
        : null;

    seen.add(key);
    recipes.push({
      id: key,
      title,
      source_url: url,
      source_name: RECIPE_SITES[site]!,
      summary: clean(raw.data.summary, 200) ?? '',
      minutes,
      servings,
      tags: raw.data.tags
        .map((t) => (typeof t === 'string' ? clean(t.toLowerCase(), 24) : null))
        .filter((t): t is string => !!t)
        .slice(0, 3),
      ingredients: ingredients.slice(0, 40),
      uses_items: usesItems,
      missing,
      expiring_items: expiringItems,
      uses_expiring_count: expiringItems.length,
      source: 'url',
    });
  }
  return rankRecipes(recipes);
}

/** Expiring items used first, then fewest missing ingredients, then cooking time (unknown last). */
export function rankRecipes(recipes: readonly Recipe[]): Recipe[] {
  const time = (r: Recipe) => r.minutes ?? Number.MAX_SAFE_INTEGER;
  return [...recipes].sort(
    (a, b) =>
      b.uses_expiring_count - a.uses_expiring_count ||
      a.missing.length - b.missing.length ||
      time(a) - time(b) ||
      a.title.localeCompare(b.title),
  );
}

// ---------------------------------------------------------------------------
// Is there enough? (recipe amount against the inventory quantity)
// ---------------------------------------------------------------------------

type Dimension = 'mass' | 'volume';

const MEASURES: Record<string, { dimension: Dimension; factor: number }> = {
  mg: { dimension: 'mass', factor: 0.001 },
  g: { dimension: 'mass', factor: 1 },
  gr: { dimension: 'mass', factor: 1 },
  gram: { dimension: 'mass', factor: 1 },
  grams: { dimension: 'mass', factor: 1 },
  kg: { dimension: 'mass', factor: 1000 },
  oz: { dimension: 'mass', factor: 28.35 },
  lb: { dimension: 'mass', factor: 453.6 },
  lbs: { dimension: 'mass', factor: 453.6 },
  ml: { dimension: 'volume', factor: 1 },
  cl: { dimension: 'volume', factor: 10 },
  dl: { dimension: 'volume', factor: 100 },
  l: { dimension: 'volume', factor: 1000 },
  lt: { dimension: 'volume', factor: 1000 },
  litre: { dimension: 'volume', factor: 1000 },
  litres: { dimension: 'volume', factor: 1000 },
  liter: { dimension: 'volume', factor: 1000 },
  liters: { dimension: 'volume', factor: 1000 },
};

/** Item units that mean "this many things". */
const COUNT_WORDS = new Set(['', 'pc', 'pcs', 'piece', 'pieces', 'x', 'each', 'item', 'items']);

const FRACTIONS: Record<string, number> = {
  '½': 0.5,
  '¼': 0.25,
  '¾': 0.75,
  '⅓': 0.333,
  '⅔': 0.667,
};

type Need =
  { kind: 'measure'; dimension: Dimension; base: number } | { kind: 'count'; count: number };

/**
 * The least a recipe quantity asks for: "200 g", "6", "1 1/2 kg", "2-3",
 * "2 x 400g". Undefined for "a handful", "1 tin" or "3 cloves", which can't
 * be compared with what's in the kitchen.
 */
export function parseNeed(text: string | null): Need | undefined {
  if (!text) return undefined;
  let t = text.trim().toLowerCase().replace(/,/g, '.');
  t = t.replace(/(\d*)\s*([½¼¾⅓⅔])/g, (_, whole: string, f: string) =>
    String(Number(whole || 0) + FRACTIONS[f]!),
  );
  t = t.replace(
    /(?:(\d+)\s+)?(\d+)\/(\d+)/g,
    (_, whole: string | undefined, n: string, d: string) =>
      String(Number(whole ?? 0) + Number(n) / Number(d)),
  );
  const packs = /^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*([a-z]+)/.exec(t);
  if (packs && MEASURES[packs[3]!]) {
    const m = MEASURES[packs[3]!]!;
    return {
      kind: 'measure',
      dimension: m.dimension,
      base: Number(packs[1]) * Number(packs[2]) * m.factor,
    };
  }
  // A range counts by its lower end: only call it short when even that is too much.
  const match = /^(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?\s*([a-z]+)?\.?(?:\s|$)/.exec(t);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const word = match[2] ?? '';
  const measure = MEASURES[word];
  if (measure)
    return { kind: 'measure', dimension: measure.dimension, base: value * measure.factor };
  // "6 red peppers" counts peppers; "3 cloves" or "2 tbsp" measure something else.
  return OTHER_MEASURES.test(word) ? undefined : { kind: 'count', count: value };
}

/** Words after a number that don't count whole items, so they can't be compared. */
const OTHER_MEASURES =
  /^(cloves?|tins?|cans?|jars?|packs?|packets?|bags?|bottles?|cartons?|tubs?|pots?|sprigs?|bunch(es)?|handfuls?|pinch(es)?|dash(es)?|splash(es)?|tsp|tbsp|teaspoons?|tablespoons?|cups?|slices?|sheets?|rashers?|sticks?|stalks?|heads?|knobs?|thumbs?|cm|inch(es)?|in|fl|pints?|qt|quarts?|portions?|servings?|balls?|fillets?|breasts?|thighs?|legs?|leaves|leaf|bulbs?|wedges?|strips?|blocks?|drops?)$/;

function haveAmount(item: InventoryItem): Need | undefined {
  if (item.quantity === null) return undefined;
  const unit = (item.unit ?? '').trim().toLowerCase();
  const measure = MEASURES[unit];
  if (measure)
    return { kind: 'measure', dimension: measure.dimension, base: item.quantity * measure.factor };
  return COUNT_WORDS.has(unit) ? { kind: 'count', count: item.quantity } : undefined;
}

/** True only when both amounts are clear and the recipe needs more than the user has. */
export function needsMoreThanHave(quantity: string | null, item: InventoryItem): boolean {
  const need = parseNeed(quantity);
  const have = haveAmount(item);
  if (!need || !have) return false;
  if (need.kind === 'measure' && have.kind === 'measure') {
    return need.dimension === have.dimension && need.base > have.base * 1.001;
  }
  if (need.kind === 'count' && have.kind === 'count') return need.count > have.count;
  return false;
}

function haveText(item: InventoryItem): string | null {
  if (item.quantity === null) return null;
  const amount = String(Math.round(item.quantity * 1000) / 1000);
  return item.unit ? `${amount} ${item.unit}` : amount;
}

// ---------------------------------------------------------------------------
// Running a suggestion
// ---------------------------------------------------------------------------

export interface ModelRequest {
  system: string;
  text: string;
}

export interface ModelReply {
  /** The input Claude gave the submit tool, or null when it never called it. */
  answer: unknown;
  /** Every URL returned by a search or a page fetch during the call, normalised. */
  seenUrls: Set<string>;
  /** `tool_use`, `end_turn`, `max_tokens`, `refusal`, ... of the last response. */
  stopReason: string | null;
  model: string;
}

export class RecipesTimeoutError extends Error {
  constructor() {
    super('Recipe suggestions timed out');
    this.name = 'RecipesTimeoutError';
  }
}

export type SuggestResult =
  | { status: 'ok'; recipes: Recipe[]; model: string }
  /** No usable answer: declined, gave up, or every recipe failed the checks. */
  | { status: 'unusable' }
  | { status: 'timeout' }
  | { status: 'unavailable' };

export function buildModelRequest(input: RecipesInput): ModelRequest {
  return {
    system: SYSTEM_PROMPT,
    text: buildUserText(input.items, input.filters, input.refresh),
  };
}

export async function suggestRecipes(
  callModel: (request: ModelRequest) => Promise<ModelReply>,
  input: RecipesInput,
): Promise<SuggestResult> {
  let reply: ModelReply;
  try {
    reply = await callModel(buildModelRequest(input));
  } catch (e) {
    if (e instanceof RecipesTimeoutError) return { status: 'timeout' };
    console.error('recipes model call failed', e);
    return { status: 'unavailable' };
  }
  if (reply.answer === null) {
    console.warn('recipes: no answer', reply.stopReason);
    return { status: 'unusable' };
  }
  const recipes = normaliseRecipes(reply.answer, input.items, input.filters, reply.seenUrls);
  if (!recipes) return { status: 'unusable' };
  // Nothing left because no reported page could be verified is a failed search, not
  // "nothing matched the filters".
  if (recipes.length === 0 && !anyVerifiedUrl(reply.answer, reply.seenUrls)) {
    return { status: 'unusable' };
  }
  return { status: 'ok', recipes, model: reply.model };
}

function anyVerifiedUrl(answer: unknown, seenUrls: ReadonlySet<string>): boolean {
  const list = (answer as { recipes?: { url?: unknown }[] }).recipes ?? [];
  return list.some((r) => {
    const key = typeof r?.url === 'string' ? normaliseUrl(r.url) : null;
    return !!key && seenUrls.has(key) && siteFor(r.url as string) !== null;
  });
}
