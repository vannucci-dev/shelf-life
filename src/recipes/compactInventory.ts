import {
  daysBetween,
  expiryStatus,
  toIsoDate,
  type IsoDate,
  type Item,
  type Location,
} from '../domain';

/**
 * The compact inventory sent to `POST /recipes` (design §4.3 step 1): just
 * what a cook needs to know, with expiry worked out on the device.
 */
export interface CompactItem {
  id: string;
  name: string;
  category: string | null;
  location: Location;
  quantity: number | null;
  unit: string | null;
  /** Days until the effective expiry, negative when past it. Null when undated. */
  days_left: number | null;
  /** Expiring soon, or past a best-before date (Req 10.2). */
  expiring: boolean;
  opened: boolean;
}

/**
 * Active items worth cooking with. Expired items (design §3) are left out, since
 * they shouldn't be eaten (Req 10.10); a best-before date that passed 7 days ago
 * or less is fine and counts as expiring.
 * Items with a quantity of 0 are used up.
 */
export function toCompactInventory(
  items: readonly Item[],
  today: IsoDate,
  soonDays: number,
): CompactItem[] {
  const result: CompactItem[] = [];
  for (const item of items) {
    if (item.status !== 'active' || item.deleted_at || item.quantity === 0) continue;
    const status = expiryStatus(item, today, soonDays);
    // Never cook expired food (Req 10.10); past best-before is fine for 7 days.
    if (status === 'expired') continue;
    const date =
      item.expiry_kind === 'none' ? undefined : (item.effective_expiry ?? item.expiry_date);
    result.push({
      id: item.id,
      name: item.name,
      category: item.category ?? null,
      location: item.location,
      quantity: item.quantity ?? null,
      unit: item.unit ?? null,
      days_left: date ? daysBetween(today, toIsoDate(date)) : null,
      expiring: status === 'past_best_before' || status === 'expiring_soon',
      opened: !!item.opened_at,
    });
  }
  return result;
}
