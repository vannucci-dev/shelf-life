import { expiryStatus, type IsoDate, type Item } from '../domain';
import { useInventory } from '../inventory/useInventory';

/**
 * Items that are expiring soon or expired, from every location, soonest first
 * (Req 3.2). Expired items come first because their dates are earliest.
 * Items with no date or `expiry_kind = 'none'` never appear (Req 3.5).
 */
export function selectUseSoon(items: readonly Item[], today: IsoDate, soonDays: number): Item[] {
  return items.filter((item) => {
    const status = expiryStatus(item, today, soonDays);
    return status === 'expired' || status === 'expiring_soon';
  });
}

/** The "Use soon" list. `items` keeps the order of `useInventory`, which sorts by effective expiry. */
export function useSoonItems(today: IsoDate) {
  const { items, soonDays, refresh } = useInventory();
  return {
    items: items === null ? null : selectUseSoon(items, today, soonDays),
    soonDays,
    refresh,
  };
}
