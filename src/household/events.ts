/**
 * "This account is in a different household now" (task 22), announced by the
 * sync engine after it swapped the device over, so screens showing the
 * household can reload and a removed member can be told (Req 11.12).
 */
export interface HouseholdChange {
  /** The household the owner removed this user from, or `null` after a join or leave. */
  removedFrom: string | null;
}

const EVENT = 'shelf-life:household-changed';

export function announceHouseholdChange(change: HouseholdChange) {
  window.dispatchEvent(new CustomEvent<HouseholdChange>(EVENT, { detail: change }));
}

/** Calls `listener` on every change. Returns a function that stops listening. */
export function onHouseholdChange(listener: (change: HouseholdChange) => void): () => void {
  const handler = (e: Event) => listener((e as CustomEvent<HouseholdChange>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
