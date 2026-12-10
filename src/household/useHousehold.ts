import { useCallback, useEffect, useState } from 'react';
import { formatShortDate, toLocalIsoDate } from '../domain';
import { useAuthService, useAuthState, type AuthState } from '../auth/authContext';
import { onHouseholdChange } from './events';
import { useHouseholdRemote } from './householdContext';
import type { HouseholdDetails, HouseholdInvite, HouseholdMember, HouseholdRemote } from './remote';

export interface HouseholdState {
  auth: AuthState;
  remote: HouseholdRemote | null;
  /** The signed-in person's household, once loaded. */
  household: HouseholdDetails | null;
  /** Why it couldn't be loaded, e.g. offline. */
  error: string;
  /** Fetches it again; resolves once it has arrived (or failed). */
  reload(): Promise<void>;
}

/**
 * The signed-in person's household (task 22, Req 11.11), fetched from the
 * server and again whenever the sync engine says it changed. Keyed by user,
 * so a different account never sees the last one's household.
 */
export function useHousehold(): HouseholdState {
  const auth = useAuthState(useAuthService());
  const remote = useHouseholdRemote();
  const userId = auth.status === 'signed_in' ? auth.user.id : null;
  const [loaded, setLoaded] = useState<{ userId: string; details: HouseholdDetails } | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    if (!remote || !userId) return;
    try {
      const details = await remote.get();
      setLoaded({ userId, details });
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your household.');
    }
  }, [remote, userId]);

  useEffect(() => {
    if (!userId) return;
    const timer = setTimeout(() => void reload(), 0);
    const stop = onHouseholdChange(() => void reload());
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [userId, reload]);

  const household = loaded && loaded.userId === userId ? loaded.details : null;
  return { auth, remote, household, error, reload };
}

/** Who takes over when the owner leaves or deletes their account: the longest-standing other member (Req 11.7). */
export function nextOwner(household: HouseholdDetails): HouseholdMember | null {
  const others = household.members
    .filter((m) => !m.is_me)
    .sort((a, b) => a.joined_at.localeCompare(b.joined_at) || a.user_id.localeCompare(b.user_id));
  return others[0] ?? null;
}

/** "You · owner", "Member · joined 2 Dec". */
export function memberLine(m: HouseholdMember): string {
  if (m.is_me) return `You · ${m.role}`;
  const role = m.role === 'owner' ? 'Owner' : 'Member';
  return `${role} · joined ${formatShortDate(toLocalIsoDate(new Date(m.joined_at)))}`;
}

/** The last day an invite works: "15 Dec". */
export function untilLabel(invite: HouseholdInvite): string {
  return formatShortDate(toLocalIsoDate(new Date(invite.expires_at)));
}
