import type { Item } from '../domain';
import type { CompactItem } from './compactInventory';
import type { SuggestedRecipe } from './remote';

/* Words and small sums for the Recipes screens (task 29). */

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Milk", "Milk, Leftover curry", "Milk, Leftover curry and 1 more". */
export function listNames(names: readonly string[], max = 2): string {
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/**
 * The pill at the bottom of a card: the expiring items it uses up, which is
 * why it was picked (Req 10.2), or else how many of its ingredients you have.
 */
export function matchPill(recipe: SuggestedRecipe): { text: string; good: boolean } {
  const expiring = [
    ...new Set(
      recipe.ingredients
        .filter((i) => i.expiring && i.status === 'have' && !i.short)
        .map((i) => capitalise(i.name)),
    ),
  ];
  if (expiring.length > 0) return { text: `Uses ${listNames(expiring)}`, good: true };
  // Not enough of something (6 peppers, 1 at home) doesn't count as having it.
  const have = recipe.ingredients.filter((i) => i.status !== 'missing' && !i.short).length;
  return {
    text: `You have ${have} of ${recipe.ingredients.length}`,
    good: recipe.ingredients.length - have <= 2,
  };
}

/**
 * The order to search with (design §4.3 step 1): items Home sent over, then
 * expiring items soonest first, then the rest by date, undated last.
 */
export function orderForSearch(
  items: readonly CompactItem[],
  focus: readonly string[],
): CompactItem[] {
  const rank = (i: CompactItem) => {
    const f = focus.indexOf(i.id);
    if (f >= 0) return f - focus.length - 1;
    return i.expiring ? 0 : 1;
  };
  return [...items].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.days_left ?? Infinity) - (b.days_left ?? Infinity) ||
      a.name.localeCompare(b.name),
  );
}

/** "Today", "1 day", "3 days", "Past best before". */
export function daysText(item: CompactItem): string | null {
  if (!item.expiring || item.days_left === null) return null;
  if (item.days_left < 0) return 'Past best before';
  if (item.days_left === 0) return 'Today';
  return item.days_left === 1 ? '1 day' : `${item.days_left} days`;
}

export function quantityText(item: CompactItem): string | null {
  if (item.quantity === null) return null;
  return item.unit ? `${item.quantity} ${item.unit}` : String(item.quantity);
}

/** "Milk and Leftover curry", "Milk, Curry and 2 more", or "what you have". */
export function searchingFor(items: readonly CompactItem[]): string {
  const names = items.filter((i) => i.expiring).map((i) => i.name);
  if (names.length === 0) return 'what you have';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return listNames(names);
}

const COUNT_UNITS = new Set(['', 'pc', 'pcs', 'piece', 'pieces', 'x', 'item', 'items', 'each']);

export function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * How much one tap of − or + changes: 1 for things you count (eggs,
 * portions), otherwise a round tenth of what you had (0.1 L, 50 g).
 */
export function stepFor(item: Pick<Item, 'quantity' | 'unit'>): number {
  const unit = (item.unit ?? '').trim().toLowerCase();
  const quantity = item.quantity ?? 1;
  if (COUNT_UNITS.has(unit) || !/^(m?g|kg|oz|lb|m?l|cl|dl|l|litres?)$/.test(unit)) {
    return quantity < 2 ? 0.25 : 1;
  }
  const raw = quantity / 10;
  const power = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 5, 10].find((n) => n * power >= raw) ?? 10;
  return round(nice * power);
}
