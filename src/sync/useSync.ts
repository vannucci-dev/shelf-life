import { useEffect, useState } from 'react';
import { useAuthState } from '../auth/authContext';
import type { AuthService } from '../auth/authService';
import type { Repository } from '../db';
import { createSyncEngine } from './engine';
import type { SyncRemote } from './remote';
import { startSyncLoop } from './syncLoop';
import { SYNC_OFF, type SyncStatus } from './syncStatus';

/**
 * Keeps this device in sync while someone is signed in (task 9). Starts the
 * sync loop on sign-in, stops it on sign-out, and reports the latest status.
 */
export function useSync(
  getRepo: () => Repository,
  auth: AuthService | null,
  remote: SyncRemote | null,
): SyncStatus {
  const authState = useAuthState(auth);
  const userId = authState.status === 'signed_in' ? authState.user.id : null;
  const [status, setStatus] = useState<{ userId: string; status: SyncStatus } | null>(null);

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
          await engine.sync();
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
    return () => {
      cancelled = true;
      loop.stop();
    };
  }, [getRepo, remote, userId]);

  if (!remote || !userId) return SYNC_OFF;
  return status?.userId === userId ? status.status : { state: 'syncing' };
}
