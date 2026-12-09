import { addDays, daysBetween, toIsoDate, type IsoDate } from './dates';
import type { Item, Location, ShelfLifeRule } from './types';

/**
 * `past_best_before` is a printed best-before date that passed 7 days ago or
 * less: still fine to eat, shown in amber. After that, and from the day after
 * any other kind of date, the item is `expired` (red). Design §3.
 */
export type ExpiryStatus = 'expired' | 'past_best_before' | 'expiring_soon' | 'fresh';

/** Days after a best-before date before the item counts as expired (design §3, Req 3.1). */
export const BEST_BEFORE_GRACE_DAYS = 7;

export interface ResolvedExpiry {
  date: IsoDate;
  /** True when the date is not printed: an estimate, or an opened-at rule (Req 4.2). */
  estimated: boolean;
  basis: 'printed' | 'estimated' | 'opened';
}

function normaliseCategory(category: string): string {
  return category.trim().toLowerCase();
}

/** The rule for a category in a location. No cross-location fallback: freezer and pantry lives differ too much. */
export function findRule(
  rules: readonly ShelfLifeRule[],
  category: string | undefined,
  location: Location,
): ShelfLifeRule | undefined {
  if (!category) return undefined;
  const key = normaliseCategory(category);
  return rules.find((r) => r.location === location && r.category === key);
}

/**
 * Where a category usually lives: the location of its first rule, e.g. tinned
 * food in the pantry and milk in the fridge. Used to pre-fill scanned items.
 */
export function defaultLocationFor(
  rules: readonly ShelfLifeRule[],
  category: string | undefined,
): Location | undefined {
  if (!category) return undefined;
  const key = normaliseCategory(category);
  return rules.find((r) => r.category === key)?.location;
}

/**
 * Default expiry for an item with no printed date (Req 4.1): `from` plus the
 * rule's unopened shelf life. Callers set `expiry_kind = 'estimated'` with it.
 */
export function estimateExpiry(
  rules: readonly ShelfLifeRule[],
  category: string | undefined,
  location: Location,
  from: string,
): IsoDate | undefined {
  const days = findRule(rules, category, location)?.days_unopened;
  return days === undefined ? undefined : addDays(toIsoDate(from), days);
}

/**
 * The date an item should be used by, and whether it is estimated.
 *
 * It is the earlier of the stored expiry date and, for an opened item whose
 * category has a "use within N days of opening" rule, `opened_at + N` (Req 3.3).
 * Items marked `none` (e.g. spices, Req 3.5) have no expiry.
 */
export function resolveExpiry(
  item: Pick<Item, 'expiry_date' | 'expiry_kind' | 'opened_at' | 'category' | 'location'>,
  rules: readonly ShelfLifeRule[],
): ResolvedExpiry | undefined {
  if (item.expiry_kind === 'none') return undefined;

  let best: ResolvedExpiry | undefined;
  if (item.expiry_date) {
    const estimated = item.expiry_kind === 'estimated';
    best = {
      date: toIsoDate(item.expiry_date),
      estimated,
      basis: estimated ? 'estimated' : 'printed',
    };
  }

  const afterOpening = item.opened_at
    ? findRule(rules, item.category, item.location)?.days_after_opening
    : undefined;
  if (item.opened_at && afterOpening !== undefined) {
    const date = addDays(toIsoDate(item.opened_at), afterOpening);
    if (!best || date < best.date) best = { date, estimated: true, basis: 'opened' };
  }

  return best;
}

/** The derived `effective_expiry` value for an item (design §3). */
export function effectiveExpiry(
  item: Pick<Item, 'expiry_date' | 'expiry_kind' | 'opened_at' | 'category' | 'location'>,
  rules: readonly ShelfLifeRule[],
): IsoDate | undefined {
  return resolveExpiry(item, rules)?.date;
}

/**
 * Expiry status, computed on read (design §3, Req 3.1, 3.4).
 *
 * Uses `effective_expiry`, falling back to `expiry_date`. "Expiring soon" means
 * the date is today or within the next `soonDays` days. A past date is
 * `past_best_before` for up to `BEST_BEFORE_GRACE_DAYS` days when it is the
 * printed best-before date (not an opened-item rule, which makes
 * `effective_expiry` earlier than `expiry_date`), and `expired` otherwise.
 * Returns null for items with no date or `expiry_kind = 'none'` (Req 3.5).
 */
export function expiryStatus(
  item: Pick<Item, 'expiry_kind' | 'expiry_date' | 'effective_expiry'>,
  today: IsoDate,
  soonDays: number,
): ExpiryStatus | null {
  if (item.expiry_kind === 'none') return null;
  const date = item.effective_expiry ?? item.expiry_date;
  if (!date) return null;
  const daysLeft = daysBetween(today, toIsoDate(date));
  if (daysLeft < 0) {
    const printedBestBefore =
      item.expiry_kind === 'best_before' &&
      !!item.expiry_date &&
      toIsoDate(item.expiry_date) === toIsoDate(date);
    return printedBestBefore && -daysLeft <= BEST_BEFORE_GRACE_DAYS
      ? 'past_best_before'
      : 'expired';
  }
  if (daysLeft <= soonDays) return 'expiring_soon';
  return 'fresh';
}
