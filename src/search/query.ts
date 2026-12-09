import { expiryStatus, type ExpiryStatus, type IsoDate, type Item, type Location } from '../domain';
import type { ItemGroup } from '../inventory/ItemListView';
import { sortByExpiry } from '../inventory/useInventory';
import { normaliseName } from './normalise';

/** Expiry status for filtering; `none` covers items with no date or no expiry (Req 3.5). */
export type StatusFilter = ExpiryStatus | 'none';
export type SortOrder = 'expiry' | 'name' | 'added';

export interface ItemFilters {
  location: Location | 'all';
  status: StatusFilter | 'all';
}

export const STATUS_LABELS: Readonly<Record<StatusFilter, string>> = {
  expired: 'Expired',
  past_best_before: 'Past best before',
  expiring_soon: 'Expiring soon',
  fresh: 'Fresh',
  none: 'No date',
};

export const SORT_LABELS: Readonly<Record<SortOrder, string>> = {
  expiry: 'Expiry date',
  name: 'Name',
  added: 'Recently added',
};

/** Req 6.2: location and expiry-status filters. */
export function filterItems(
  items: readonly Item[],
  filters: ItemFilters,
  today: IsoDate,
  soonDays: number,
): Item[] {
  return items.filter((item) => {
    if (filters.location !== 'all' && item.location !== filters.location) return false;
    if (filters.status === 'all') return true;
    return (expiryStatus(item, today, soonDays) ?? 'none') === filters.status;
  });
}

const byName = (a: Item, b: Item) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

/** Req 6.2: sort by name (A–Z), expiry (soonest first, undated last) or date added (newest first). */
export function sortItems(items: readonly Item[], order: SortOrder): Item[] {
  switch (order) {
    case 'expiry':
      return sortByExpiry(items);
    case 'name': {
      // Within one name, soonest expiry first.
      const byExpiry = sortByExpiry(items);
      const rank = new Map(byExpiry.map((item, i) => [item.id, i]));
      return byExpiry.sort((a, b) => byName(a, b) || rank.get(a.id)! - rank.get(b.id)!);
    }
    case 'added':
      return [...items].sort((a, b) => b.created_at.localeCompare(a.created_at) || byName(a, b));
  }
}

/**
 * Req 6.3: entries with the same name (ignoring case, accents and spacing) are
 * grouped so each one's quantity and date show side by side. The key is the
 * normalised name and the display name comes from the first entry. Groups come in the
 * order of their first entry, and entries keep their order inside a group.
 */
export function groupDuplicates(items: readonly Item[]): ItemGroup[] {
  const groups = new Map<string, { key: string; name: string; items: Item[] }>();
  for (const item of items) {
    const key = normaliseName(item.name);
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { key, name: item.name, items: [item] });
  }
  return [...groups.values()];
}
