import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import { FORMER_MEMBER, type Item } from '../domain';
import { onHouseholdChange } from './events';
import { useHouseholdRemote } from './householdContext';
import type { HouseholdRemote } from './remote';

/**
 * Who is in the household, for "Added by <name>" on items (Req 11.13).
 *
 * The member list comes from `get_household()` and is kept on the device, so
 * names still show offline. It is fetched again when it is older than
 * `MAX_AGE_MS`, when the household changes, after someone changes their name,
 * and when an item names someone the list doesn't have yet (a new member).
 */

export interface MemberName {
  user_id: string;
  name: string;
}

interface Snapshot {
  userId: string;
  members: MemberName[];
  fetchedAt: number;
}

const STORAGE_PREFIX = 'shelf-life:members:';
const MAX_AGE_MS = 5 * 60_000;
/** At most one fetch a minute for an unknown member. */
const UNKNOWN_RETRY_MS = 60_000;

let current: Snapshot | null = null;
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let lastUnknownFetch = 0;

function storageKey(userId: string) {
  return STORAGE_PREFIX + userId;
}

function read(userId: string): Snapshot | null {
  if (current?.userId === userId) return current;
  try {
    const raw = localStorage.getItem(storageKey(userId));
    const parsed = raw ? (JSON.parse(raw) as Snapshot) : null;
    current = parsed && parsed.userId === userId && Array.isArray(parsed.members) ? parsed : null;
  } catch {
    current = null;
  }
  return current;
}

function write(snapshot: Snapshot) {
  current = snapshot;
  try {
    localStorage.setItem(storageKey(snapshot.userId), JSON.stringify(snapshot));
  } catch {
    // Storage full or blocked: the names still show until the app reloads.
  }
  for (const listener of listeners) listener();
}

/** Fetches the member list for `userId` now. Failures keep the cached list. */
export function refreshMembers(remote: HouseholdRemote, userId: string): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = remote
    .get()
    .then((details) =>
      write({
        userId,
        members: details.members.map((m) => ({ user_id: m.user_id, name: m.name })),
        fetchedAt: Date.now(),
      }),
    )
    .catch(() => {})
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Forgets the cached list (tests). */
export function resetMembersCache() {
  current = null;
  inFlight = null;
  lastUnknownFetch = 0;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Who added an item, for showing.
 * `text` reads "Added by you" or "Added by Ben"; `mine` is true for the former.
 */
export interface AddedBy {
  text: string;
  /** Just the person: "you", "Ben" or "a former member". */
  who: string;
  mine: boolean;
}

/**
 * Returns a function that says who added an item, or `null` when it shouldn't
 * be shown: signed out, a household of one, or someone who isn't known (yet).
 */
export function useAddedBy(): (item: Pick<Item, 'created_by'>) => AddedBy | null {
  const auth = useAuthService();
  const authState = useAuthState(auth);
  const remote = useHouseholdRemote();
  const userId = authState.status === 'signed_in' ? authState.user.id : null;
  const snapshot = useSyncExternalStore(
    subscribe,
    () => (userId ? read(userId) : null),
    () => null,
  );

  useEffect(() => {
    if (!remote || !userId) return;
    const cached = read(userId);
    if (!cached || Date.now() - cached.fetchedAt > MAX_AGE_MS) void refreshMembers(remote, userId);
    return onHouseholdChange(() => void refreshMembers(remote, userId));
  }, [remote, userId]);

  return useCallback(
    (item: Pick<Item, 'created_by'>) => {
      if (!userId || !snapshot) return null;
      const by = item.created_by ?? userId;
      const member = snapshot.members.find((m) => m.user_id === by);
      if (by !== userId && by !== FORMER_MEMBER && !member) {
        // Someone the list doesn't have: they joined since it was fetched (or
        // this device just joined their household), or they left. Nothing is
        // shown for them until a fresh list names them.
        if (remote && Date.now() - lastUnknownFetch > UNKNOWN_RETRY_MS) {
          lastUnknownFetch = Date.now();
          queueMicrotask(() => void refreshMembers(remote, userId));
        }
        return null;
      }
      if (snapshot.members.length < 2) return null;
      if (by === userId) return { text: 'Added by you', who: 'you', mine: true };
      if (member) return { text: `Added by ${member.name}`, who: member.name, mine: false };
      return { text: 'Added by a former member', who: 'a former member', mine: false };
    },
    [userId, snapshot, remote],
  );
}
