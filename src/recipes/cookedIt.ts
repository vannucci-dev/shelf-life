import type { Item } from '../domain';
import type { SuggestedRecipe } from './remote';

/**
 * "Cooked it" (task 17, Req 10.6, design §4.3 step 5): for each inventory item
 * a recipe uses, suggest how much is left after cooking. Pure, so the
 * arithmetic is tested directly; the sheet lets the user correct every row.
 */

type Dimension = 'mass' | 'volume';

/** Units we can convert, to grams or millilitres. */
const UNITS: Record<string, { dimension: Dimension; factor: number }> = {
  mg: { dimension: 'mass', factor: 0.001 },
  g: { dimension: 'mass', factor: 1 },
  gr: { dimension: 'mass', factor: 1 },
  gram: { dimension: 'mass', factor: 1 },
  kg: { dimension: 'mass', factor: 1000 },
  kilo: { dimension: 'mass', factor: 1000 },
  oz: { dimension: 'mass', factor: 28.35 },
  lb: { dimension: 'mass', factor: 453.6 },
  ml: { dimension: 'volume', factor: 1 },
  cl: { dimension: 'volume', factor: 10 },
  dl: { dimension: 'volume', factor: 100 },
  l: { dimension: 'volume', factor: 1000 },
  litre: { dimension: 'volume', factor: 1000 },
  liter: { dimension: 'volume', factor: 1000 },
  tsp: { dimension: 'volume', factor: 5 },
  teaspoon: { dimension: 'volume', factor: 5 },
  tbsp: { dimension: 'volume', factor: 15 },
  tablespoon: { dimension: 'volume', factor: 15 },
  cup: { dimension: 'volume', factor: 240 },
};

/** Item units that mean "a number of things", like 6 eggs. */
const COUNT_UNITS = new Set(['', 'pc', 'pcs', 'piece', 'x', 'item', 'each', 'unit']);

const FRACTIONS: Record<string, string> = {
  '½': '.5',
  '¼': '.25',
  '¾': '.75',
  '⅓': '.333',
  '⅔': '.667',
  '⅛': '.125',
};

/** "Grams" → "gram", "tins" → "tin", "L" → "l". */
function normaliseWord(word: string): string {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w in UNITS || w.length <= 2) return w;
  if (/(?:oes|ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
  return w.endsWith('s') ? w.slice(0, -1) : w;
}

export type Amount =
  | { kind: 'measure'; dimension: Dimension; base: number }
  | { kind: 'count'; count: number; word: string };

const NUMBER = String.raw`(\d+(?:\.\d+)?|\.\d+)`;

/**
 * Reads a recipe quantity: "200 g", "1.5kg", "2", "3 cloves", "1 x 400g tin",
 * "½ tsp", "1 1/2 cups". Returns `undefined` for "a handful" or "to taste".
 */
export function parseAmount(text: string | null | undefined): Amount | undefined {
  if (!text) return undefined;
  let t = text.trim().toLowerCase().replace(/,/g, '.');
  // "1½" → "1.5", "½" → "0.5", "1 1/2" → "1.5", "3/4" → "0.75".
  t = t.replace(
    /(\d*)\s*([½¼¾⅓⅔⅛])/g,
    (_, whole: string, f: string) => `${whole || '0'}${FRACTIONS[f]}`,
  );
  t = t.replace(
    /(?:(\d+)\s+)?(\d+)\/(\d+)/g,
    (_, whole: string | undefined, n: string, d: string) =>
      String(Number(whole ?? 0) + Number(n) / Number(d)),
  );

  // "2 x 400g tins": packs times size.
  const packs = new RegExp(String.raw`^${NUMBER}\s*[x×]\s*${NUMBER}\s*([a-z]+)`).exec(t);
  if (packs && UNITS[normaliseWord(packs[3]!)]) {
    const unit = UNITS[normaliseWord(packs[3]!)]!;
    return {
      kind: 'measure',
      dimension: unit.dimension,
      base: Number(packs[1]) * Number(packs[2]) * unit.factor,
    };
  }

  // Ranges like "2-3" use the larger number: better to suggest a little too much used.
  const match = new RegExp(
    String.raw`^${NUMBER}(?:\s*(?:-|–|to)\s*${NUMBER})?\s*([a-z]+\.?)?`,
  ).exec(t);
  if (!match) return undefined;
  const value = Number(match[2] ?? match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const word = match[3] ? normaliseWord(match[3]) : '';
  const unit = UNITS[word];
  if (unit) return { kind: 'measure', dimension: unit.dimension, base: value * unit.factor };
  return { kind: 'count', count: value, word };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * How much of `item` is left after using `amount`, in the item's own unit, or
 * `null` when the two can't be compared (e.g. "a splash" of a 1 L carton).
 */
export function quantityLeft(
  item: Pick<Item, 'quantity' | 'unit'>,
  amount: Amount | undefined,
): number | null {
  if (item.quantity === undefined || !amount) return null;
  const itemWord = normaliseWord(item.unit?.trim() ?? '');
  const itemUnit = UNITS[itemWord];
  let used: number;
  if (amount.kind === 'measure') {
    if (!itemUnit || itemUnit.dimension !== amount.dimension) return null;
    used = amount.base / itemUnit.factor;
  } else {
    if (itemUnit) return null;
    const sameThing = amount.word === '' ? COUNT_UNITS.has(itemWord) : amount.word === itemWord;
    if (!sameThing) return null;
    used = amount.count;
  }
  return Math.max(0, round(item.quantity - used));
}

export interface CookedRow {
  item: Item;
  /** What the recipe asks for, e.g. "200 g spinach". */
  uses: string;
  /** Suggested quantity left, or `null` when we can't tell. */
  suggestedLeft: number | null;
  /** Ticked when there's a confident change to make. */
  include: boolean;
}

export interface CookedPlan {
  rows: CookedRow[];
  /** Names of ingredients whose item is no longer in the inventory. */
  gone: string[];
}

/** The checklist for a recipe: one row per inventory item it uses, still in stock. */
export function cookedPlan(recipe: SuggestedRecipe, activeItems: readonly Item[]): CookedPlan {
  const byId = new Map(activeItems.map((i) => [i.id, i]));
  const rows: CookedRow[] = [];
  const gone: string[] = [];
  for (const id of recipe.uses_items) {
    const ingredients = recipe.ingredients.filter((i) => i.item_id === id);
    const item = byId.get(id);
    if (!item || item.quantity === 0) {
      gone.push(ingredients[0]?.name ?? 'an item');
      continue;
    }
    // One item can appear twice ("butter" for the sauce and the topping): add the amounts up.
    let suggestedLeft: number | null = null;
    let remaining: Pick<Item, 'quantity' | 'unit'> = item;
    for (const ingredient of ingredients) {
      const left = quantityLeft(remaining, parseAmount(ingredient.quantity));
      if (left === null) {
        suggestedLeft = null;
        break;
      }
      suggestedLeft = left;
      remaining = { ...remaining, quantity: left };
    }
    rows.push({
      item,
      uses: ingredients.map((i) => [i.quantity, i.name].filter(Boolean).join(' ')).join(', '),
      suggestedLeft,
      include: suggestedLeft !== null,
    });
  }
  return { rows, gone };
}

/** One change to apply through the repository. */
export type CookedChange =
  { kind: 'finish'; itemId: string } | { kind: 'reduce'; itemId: string; quantity: number };

/**
 * Turns the user's choices into changes: nothing left (or an item with no
 * quantity) is used up; a lower quantity is a reduction; the same quantity or
 * an empty box is no change.
 */
export function cookedChanges(
  choices: readonly { item: Item; include: boolean; left: number | null }[],
): CookedChange[] {
  const changes: CookedChange[] = [];
  for (const { item, include, left } of choices) {
    if (!include) continue;
    if (item.quantity === undefined || (left !== null && left <= 0)) {
      changes.push({ kind: 'finish', itemId: item.id });
    } else if (left === null) {
      continue; // An empty box: leave the item alone rather than guess.
    } else if (left !== item.quantity) {
      changes.push({ kind: 'reduce', itemId: item.id, quantity: round(left) });
    }
  }
  return changes;
}
