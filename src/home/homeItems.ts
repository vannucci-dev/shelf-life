import { expiryStatus, type IsoDate, type Item } from '../domain';

export interface HomeItems {
  /** Due within the "soon" window, plus best-before dates in their 7-day grace (amber). */
  due: Item[];
  /** Past a use-by, estimated or opened-rule date, or 8+ days past best before (red). */
  expired: Item[];
  /** The next dated item after the window, for the all-clear card. */
  nextUp: Item | null;
}

/**
 * Splits the inventory for Home (Req 3.2, design §3): the green hero card's
 * items and the red Expired card's. `items` keeps the order of `useInventory`
 * (soonest expiry first). Items with no date or no expiry never appear (Req 3.5).
 */
export function splitHome(items: readonly Item[], today: IsoDate, soonDays: number): HomeItems {
  const due: Item[] = [];
  const expired: Item[] = [];
  let nextUp: Item | null = null;
  for (const item of items) {
    const status = expiryStatus(item, today, soonDays);
    if (status === 'expired') expired.push(item);
    else if (status === 'past_best_before' || status === 'expiring_soon') due.push(item);
    else if (status === 'fresh' && !nextUp) nextUp = item;
  }
  return { due, expired, nextUp };
}

/** Home shows the "N of 5 items added" card until the inventory first reaches this many. */
export const ONBOARDING_TARGET = 5;

const ONBOARDED_KEY = 'shelf-life:onboarded';

/** True once the inventory has reached 5 items on this device; the card never comes back. */
export function hasOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) !== null;
  } catch {
    return false;
  }
}

export function markOnboarded(): void {
  try {
    localStorage.setItem(ONBOARDED_KEY, new Date().toISOString());
  } catch {
    // Private mode: the card simply shows again next time.
  }
}
