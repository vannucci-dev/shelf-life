/**
 * Barcode lookup (task 11, Req 9.1, ADR-0004). Pure logic with the database and
 * network injected, so it runs under Vitest as well as in the Deno edge runtime.
 *
 * Order: the shared `products` cache, then Open Food Facts. A product found on
 * Open Food Facts is cached so the next lookup, by anyone, never leaves our server.
 */

export interface ProductRow {
  barcode: string;
  name: string;
  brand: string | null;
  quantity_text: string | null;
  category: string | null;
  source: 'open_food_facts' | 'user';
  fetched_at: string;
}

export interface BarcodeLookupDeps {
  getCached(barcode: string): Promise<ProductRow | null>;
  putCached(row: ProductRow): Promise<void>;
  /** `fetch` for Open Food Facts. The caller sets the User-Agent and timeout. */
  fetchOpenFoodFacts(url: string): Promise<Response>;
  now(): string;
}

export type BarcodeLookupResult =
  | { status: 'found'; product: ProductRow; cached: boolean }
  | { status: 'not_found' }
  | { status: 'invalid' }
  | { status: 'unavailable' };

/**
 * Open Food Facts asks apps to identify themselves. The name and version are
 * enough; no contact details or anything about the user are sent (ADR-0004).
 */
export const USER_AGENT = 'ShelfLife/0.1';

/** Products cached longer than this are fetched again, since names and sizes do change. */
export const CACHE_MAX_AGE_DAYS = 90;

const OFF_FIELDS = [
  'product_name',
  'product_name_en',
  'generic_name',
  'generic_name_en',
  'brands',
  'quantity',
  'categories_tags',
].join(',');

export function openFoodFactsUrl(barcode: string): string {
  return `https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=${OFF_FIELDS}`;
}

/** Same rule as the `products.barcode` check constraint. */
export function isValidBarcode(code: string): boolean {
  return /^[0-9]{6,14}$/.test(code);
}

/**
 * Open Food Facts category tags, most specific first, mapped to the categories
 * in our shelf-life rules (src/domain/shelf-life-rules.json). The first tag that
 * contains a key wins, so more specific keys come before broader ones.
 */
const CATEGORY_KEYWORDS: readonly [string, string][] = [
  ['fresh-herbs', 'fresh_herbs'],
  ['dried-herbs', 'dried_herbs'],
  ['ground-spices', 'ground_spices'],
  ['whole-spices', 'whole_spices'],
  ['spices', 'ground_spices'],
  ['salads', 'bagged_salad'],
  ['leaf-vegetables', 'leafy_greens'],
  ['berries', 'berries'],
  ['frozen-vegetables', 'frozen_vegetables'],
  ['frozen-foods', 'frozen_vegetables'],
  ['ice-creams', 'ice_cream'],
  ['canned', 'tinned_food'],
  ['root-vegetables', 'root_vegetables'],
  ['potatoes', 'root_vegetables'],
  ['fresh-fruits', 'fruit'],
  ['fresh-vegetables', 'vegetables'],
  ['milks', 'milk'],
  ['creams', 'cream'],
  ['yogurts', 'yoghurt'],
  ['hard-cheeses', 'hard_cheese'],
  ['soft-cheeses', 'soft_cheese'],
  ['fresh-cheeses', 'soft_cheese'],
  ['cheeses', 'hard_cheese'],
  ['butters', 'butter'],
  ['eggs', 'eggs'],
  ['minced', 'mince'],
  ['poultries', 'raw_poultry'],
  ['chickens', 'raw_poultry'],
  ['smoked-fishes', 'smoked_fish'],
  ['smoked-salmons', 'smoked_fish'],
  ['fishes', 'raw_fish'],
  ['hams', 'cooked_meat'],
  ['prepared-meats', 'cooked_meat'],
  ['meats', 'raw_meat'],
  ['tofu', 'tofu'],
  ['hummus', 'hummus'],
  ['juices', 'juice'],
  ['breads', 'bread'],
  ['jams', 'jam'],
  ['pestos', 'pesto'],
  ['pasta-sauces', 'pasta_sauce'],
  ['tomato-sauces', 'pasta_sauce'],
  ['mayonnaises', 'mayonnaise'],
  ['pickles', 'pickles'],
  ['stocks', 'stock'],
  ['broths', 'stock'],
  ['condiments', 'condiments'],
  ['sauces', 'condiments'],
  ['rices', 'rice'],
  ['pastas', 'pasta'],
  ['flours', 'flour'],
  ['breakfast-cereals', 'cereal'],
  ['cereals', 'cereal'],
  ['nuts', 'nuts'],
  ['oils', 'oil'],
];

export function mapCategory(tags: readonly string[] | undefined): string | null {
  if (!tags?.length) return null;
  // Open Food Facts lists tags broadest first; check the most specific first.
  for (const tag of [...tags].reverse()) {
    const name = tag.replace(/^[a-z]{2}:/, '');
    for (const [key, category] of CATEGORY_KEYWORDS) {
      if (name === key || name.endsWith(`-${key}`) || name.startsWith(`${key}-`)) return category;
    }
  }
  return null;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || null;
}

/** Turns an Open Food Facts v2 product into a cache row, or null if it has no usable name. */
export function toProductRow(
  barcode: string,
  product: Record<string, unknown>,
  fetchedAt: string,
): ProductRow | null {
  const name =
    text(product.product_name_en) ??
    text(product.product_name) ??
    text(product.generic_name_en) ??
    text(product.generic_name);
  if (!name) return null;
  // "Heinz, Kraft Heinz" lists the brand and its owner; the first is the one on the pack.
  const brand = text(product.brands)?.split(',')[0]?.trim() || null;
  const tags = Array.isArray(product.categories_tags)
    ? product.categories_tags.filter((t): t is string => typeof t === 'string')
    : undefined;
  return {
    barcode,
    name,
    brand,
    quantity_text: text(product.quantity),
    category: mapCategory(tags),
    source: 'open_food_facts',
    fetched_at: fetchedAt,
  };
}

function isFresh(row: ProductRow, now: string): boolean {
  const age = Date.parse(now) - Date.parse(row.fetched_at);
  return row.source === 'user' || age < CACHE_MAX_AGE_DAYS * 86_400_000;
}

export async function lookupBarcode(
  deps: BarcodeLookupDeps,
  code: string,
): Promise<BarcodeLookupResult> {
  if (!isValidBarcode(code)) return { status: 'invalid' };

  const cached = await deps.getCached(code);
  const now = deps.now();
  if (cached && isFresh(cached, now)) return { status: 'found', product: cached, cached: true };

  let body: { status?: number; product?: Record<string, unknown> } | null = null;
  try {
    const response = await deps.fetchOpenFoodFacts(openFoodFactsUrl(code));
    // Open Food Facts answers 404 with `status: 0` for unknown codes.
    if (response.status === 404) body = { status: 0 };
    else if (response.ok) body = await response.json();
  } catch {
    body = null;
  }

  if (!body) {
    // Open Food Facts is down or slow: a stale cache entry beats nothing.
    return cached ? { status: 'found', product: cached, cached: true } : { status: 'unavailable' };
  }

  const row = body.status === 1 && body.product ? toProductRow(code, body.product, now) : null;
  if (!row)
    return cached ? { status: 'found', product: cached, cached: true } : { status: 'not_found' };

  try {
    await deps.putCached(row);
  } catch (e) {
    // The lookup still succeeded; the next one simply asks Open Food Facts again.
    console.error('products cache write failed', e);
  }
  return { status: 'found', product: row, cached: false };
}
