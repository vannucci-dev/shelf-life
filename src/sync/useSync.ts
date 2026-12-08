import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState } from '../auth/authContext';
import type { AuthService } from '../auth/authService';
import type { Repository } from '../db';
import { announceHouseholdChange } from '../household/events';
import { createSyncEngine } from './engine';
import type { SyncRemote } from './remote';
import { startSyncLoop, type SyncLoop } from './syncLoop';
import { SYNC_OFF, type SyncNow, type SyncStatus } from './syncStatus';

/**
 * Keeps this device in sync while someone is signed in (task 9). Starts the
 * sync loop on sign-in, stops it on sign-out, and reports the latest status.
 * `syncNow` runs one sync on demand and waits for it.
 */
export function useSync(
  getRepo: () => Repository,
  auth: AuthService | null,
  remote: SyncRemote | null,
): { status: SyncStatus; syncNow: SyncNow } {
  const authState = useAuthState(auth);
  const userId = authState.status === 'signed_in' ? authState.user.id : null;
  const [status, setStatus] = useState<{ userId: string; status: SyncStatus } | null>(null);
  const loopRef = useRef<SyncLoop | null>(null);
  const syncNow = useCallback<SyncNow>(() => loopRef.current?.request() ?? Promise.resolve(), []);

  useEffect(() => {
    if (!remote || !userId) return;
    const engine = createSyncEngine({ repo: getRepo(), remote, userId });
    let lastSyncedAt: Date | undefined;
    let cancelled = false;
    const report = (next: SyncStatus) => {
      if (!cancelled) setStatus({ userId, status: next });
    };

    const loop = startSyncLoop({
      run: async () => {
        report({ state: 'syncing', lastSyncedAt });
        try {
          const result = await engine.sync();
          if (result.householdChanged && !cancelled)
            announceHouseholdChange(result.householdChanged);
          lastSyncedAt = new Date();
          report({ state: 'synced', lastSyncedAt });
        } catch (error) {
          report({
            state: 'error',
            message: error instanceof Error ? error.message : String(error),
            lastSyncedAt,
          });
        }
      },
    });
    loopRef.current = loop;
    return () => {
      cancelled = true;
      loop.stop();
      if (loopRef.current === loop) loopRef.current = null;
    };
  }, [getRepo, remote, userId]);

  if (!remote || !userId) return { status: SYNC_OFF, syncNow };
  return {
    status: status?.userId === userId ? status.status : { state: 'syncing' },
    syncNow,
  };
}
